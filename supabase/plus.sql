-- PULSE: Plus — фоны чата, пробный период, лимиты, приоритет в очереди.

alter table public.profiles
  add column if not exists chat_bg text not null default 'default',
  add column if not exists plan_until timestamptz,
  add column if not exists trial_used boolean not null default false;

alter table public.profiles drop constraint if exists profiles_chat_bg_check;
alter table public.profiles add constraint profiles_chat_bg_check
  check (chat_bg in ('default', 'aurora', 'graphite', 'dawn', 'noir'));

create or replace function public.plan_active(p_plan text, p_until timestamptz)
returns boolean
language sql
immutable
as $$
  select p_plan = 'plus' and (p_until is null or p_until > now());
$$;

-- Профиль отдаёт фон и срок подписки.
drop function if exists public.ensure_profile();

create function public.ensure_profile()
returns table (
  code text,
  recovery_code text,
  age_ok boolean,
  nickname text,
  created boolean,
  code_confirmed boolean,
  gender text,
  pref_gender text,
  accent text,
  plan text,
  chat_bg text,
  plan_until timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  new_code text;
  new_recovery text;
  new_hash text;
  exists_row boolean;
begin
  if me is null then
    raise exception 'not authenticated';
  end if;

  select true into exists_row from public.profiles where id = me;

  if exists_row is not true then
    loop
      new_code := (array['kestrel','harbor','quartz','cedar','flint','north','ember','willow','maple','otter'])[1 + floor(random() * 10)::int]
        || '-' || substr(md5(random()::text), 1, 4);
      new_recovery := public.make_token(20);
      new_hash := encode(extensions.digest(new_recovery, 'sha256'), 'hex');
      exit when not exists (
        select 1 from public.profiles p
        where p.code = new_code or p.recovery_hash = new_hash
      );
    end loop;

    insert into public.profiles (id, code, recovery_hash, login_email)
    values (me, new_code, new_hash, 'u_' || substr(new_hash, 1, 24) || '@example.com');

    return query
    select p.code, new_recovery, p.age_ok, p.nickname, true, p.code_confirmed,
           p.gender, p.pref_gender, p.accent,
           case when public.plan_active(p.plan, p.plan_until) then 'plus' else 'free' end,
           p.chat_bg, p.plan_until
    from public.profiles p where p.id = me;
    return;
  end if;

  return query
  select p.code, null::text, p.age_ok, p.nickname, false, p.code_confirmed,
         p.gender, p.pref_gender, p.accent,
         case when public.plan_active(p.plan, p.plan_until) then 'plus' else 'free' end,
         p.chat_bg, p.plan_until
  from public.profiles p where p.id = me;
end;
$$;

-- Фон чата: только для активного Plus.
create or replace function public.set_chat_bg(p_bg text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  active boolean;
begin
  if auth.uid() is null then
    raise exception 'not authenticated';
  end if;

  if p_bg not in ('default', 'aurora', 'graphite', 'dawn', 'noir') then
    raise exception 'bad background';
  end if;

  perform public.ensure_profile();

  select public.plan_active(plan, plan_until) into active
  from public.profiles where id = auth.uid();

  if p_bg <> 'default' and active is not true then
    raise exception 'plus required';
  end if;

  update public.profiles set chat_bg = p_bg where id = auth.uid();
end;
$$;

-- Пробный период Plus: 3 дня, один раз.
create or replace function public.start_plus_trial()
returns timestamptz
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  used boolean;
  until timestamptz;
begin
  if me is null then
    raise exception 'not authenticated';
  end if;

  perform public.ensure_profile();

  select trial_used into used from public.profiles where id = me;
  if used is true then
    raise exception 'trial used';
  end if;

  until := now() + interval '3 days';
  update public.profiles
  set trial_used = true,
      plan = 'plus',
      plan_until = until
  where id = me;

  return until;
end;
$$;

-- История: у Plus без ограничений, у остальных последние 20 разговоров.
create or replace function public.my_threads()
returns table (
  conversation_id uuid,
  peer_code text,
  peer_nickname text,
  topic_id text,
  mode text,
  saved boolean,
  last_body text,
  unread integer
)
language sql
security definer
set search_path = public
as $$
  with me as (
    select auth.uid() as id
  ),
  my_plan as (
    select case when public.plan_active(p.plan, p.plan_until) then 1 else 0 end as plus
    from public.profiles p, me
    where p.id = me.id
  )
  select
    p.conversation_id,
    pr.code,
    pr.nickname,
    c.topic_id,
    c.mode,
    p.saved,
    (
      select m.body
      from public.messages m
      where m.conversation_id = p.conversation_id
      order by m.created_at desc
      limit 1
    ),
    (
      select count(*)::integer
      from public.messages m
      where m.conversation_id = p.conversation_id
        and m.sender_id is distinct from me.id
        and m.created_at > coalesce(p.last_read_at, '-infinity'::timestamptz)
    )
  from public.participants p
  join public.conversations c on c.id = p.conversation_id
  join public.participants other
    on other.conversation_id = p.conversation_id
   and other.user_id <> p.user_id
  join public.profiles pr on pr.id = other.user_id
  cross join me
  where p.user_id = me.id
    and not exists (
      select 1 from public.blocks b
      where (b.blocker_id = me.id and b.blocked_id = other.user_id)
         or (b.blocker_id = other.user_id and b.blocked_id = me.id)
    )
  order by coalesce(
    (
      select max(m.created_at)
      from public.messages m
      where m.conversation_id = p.conversation_id
    ),
    p.joined_at
  ) desc
  limit (select case when plus = 1 then 100 else 20 end from my_plan);
$$;

-- Очередь: активные Plus поднимаются на шаг выше.
create or replace function public.join_queue(p_mode text, p_topic text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  existing uuid;
  partner uuid;
  conv uuid;
  topic text;
  ready boolean;
  my_gender text;
  my_pref text;
begin
  if me is null then
    raise exception 'not authenticated';
  end if;
  if p_mode not in ('free', 'topic') then
    raise exception 'bad mode';
  end if;

  topic := nullif(p_topic, '');
  if p_mode = 'free' then
    topic := null;
  elsif topic is null or topic not in ('anime','cinema','games','books','mind','humor','flirt') then
    raise exception 'bad topic';
  end if;

  perform public.ensure_profile();

  select (p.age_ok and p.nickname is not null and p.code_confirmed), p.gender, p.pref_gender
  into ready, my_gender, my_pref
  from public.profiles p
  where p.id = me;

  if ready is not true then
    raise exception 'profile incomplete';
  end if;

  select q.matched_conversation_id into existing
  from public.queue q
  where q.user_id = me;

  if existing is not null then
    delete from public.queue where user_id = me;
    return existing;
  end if;

  delete from public.queue
  where updated_at < now() - interval '45 seconds'
    and matched_conversation_id is null;

  select q.user_id into partner
  from public.queue q
  join public.profiles pp on pp.id = q.user_id
  where q.user_id <> me
    and q.matched_conversation_id is null
    and q.updated_at > now() - interval '45 seconds'
    and pp.nickname is not null
    and (
      (p_mode = 'free' and q.mode = 'free')
      or (p_mode = 'topic' and q.mode = 'topic' and q.topic_id = topic)
    )
    and (my_pref = 'any' or pp.gender = my_pref)
    and (pp.pref_gender = 'any' or pp.gender = 'any' or my_gender = pp.pref_gender)
    and not exists (
      select 1 from public.blocks b
      where (b.blocker_id = me and b.blocked_id = q.user_id)
         or (b.blocker_id = q.user_id and b.blocked_id = me)
    )
  order by
    case when public.plan_active(pp.plan, pp.plan_until) then 0 else 1 end,
    q.created_at
  for update of q skip locked
  limit 1;

  if partner is null then
    insert into public.queue (user_id, mode, topic_id, created_at, updated_at)
    values (me, p_mode, topic, now(), now())
    on conflict (user_id) do update
      set mode = excluded.mode,
          topic_id = excluded.topic_id,
          updated_at = now(),
          created_at = case
            when public.queue.mode is distinct from excluded.mode
              or public.queue.topic_id is distinct from excluded.topic_id
            then now()
            else public.queue.created_at
          end;
    return null;
  end if;

  insert into public.conversations (mode, topic_id)
  values (p_mode, topic)
  returning id into conv;

  insert into public.participants (conversation_id, user_id)
  values (conv, me), (conv, partner);

  update public.queue
  set matched_conversation_id = conv
  where user_id = partner;

  delete from public.queue where user_id = me;
  return conv;
end;
$$;

revoke all on function public.set_chat_bg(text) from public, anon;
revoke all on function public.start_plus_trial() from public, anon;
grant execute on function public.set_chat_bg(text) to authenticated;
grant execute on function public.start_plus_trial() to authenticated;
revoke all on function public.plan_active(text, timestamptz) from public, anon;
grant execute on function public.plan_active(text, timestamptz) to authenticated, service_role;
