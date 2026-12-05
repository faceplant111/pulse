-- PULSE: пол, предпочтение по полу, оформление профиля, тариф.

alter table public.profiles
  add column if not exists gender text,
  add column if not exists pref_gender text not null default 'any',
  add column if not exists accent text not null default 'blue',
  add column if not exists plan text not null default 'free';

alter table public.profiles drop constraint if exists profiles_gender_check;
alter table public.profiles add constraint profiles_gender_check
  check (gender is null or gender in ('m', 'f'));

alter table public.profiles drop constraint if exists profiles_pref_gender_check;
alter table public.profiles add constraint profiles_pref_gender_check
  check (pref_gender in ('any', 'm', 'f'));

alter table public.profiles drop constraint if exists profiles_accent_check;
alter table public.profiles add constraint profiles_accent_check
  check (accent in ('blue', 'ice', 'mint', 'sand', 'rose'));

alter table public.profiles drop constraint if exists profiles_plan_check;
alter table public.profiles add constraint profiles_plan_check
  check (plan in ('free', 'plus'));

create or replace function public.set_gender(p_gender text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'not authenticated';
  end if;

  if p_gender is not null and p_gender not in ('m', 'f') then
    raise exception 'bad gender';
  end if;

  perform public.ensure_profile();
  update public.profiles set gender = p_gender where id = auth.uid();
end;
$$;

create or replace function public.set_pref_gender(p_pref text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'not authenticated';
  end if;

  if p_pref not in ('any', 'm', 'f') then
    raise exception 'bad pref';
  end if;

  perform public.ensure_profile();
  update public.profiles set pref_gender = p_pref where id = auth.uid();
end;
$$;

create or replace function public.set_accent(p_accent text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'not authenticated';
  end if;

  if p_accent not in ('blue', 'ice', 'mint', 'sand', 'rose') then
    raise exception 'bad accent';
  end if;

  perform public.ensure_profile();
  update public.profiles set accent = p_accent where id = auth.uid();
end;
$$;

-- Профиль отдаёт новые поля.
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
  plan text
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
           p.gender, p.pref_gender, p.accent, p.plan
    from public.profiles p where p.id = me;
    return;
  end if;

  return query
  select p.code, null::text, p.age_ok, p.nickname, false, p.code_confirmed,
         p.gender, p.pref_gender, p.accent, p.plan
  from public.profiles p where p.id = me;
end;
$$;

-- Очередь учитывает пол обоих.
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
  order by q.created_at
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

revoke all on function public.set_gender(text) from public, anon;
revoke all on function public.set_pref_gender(text) from public, anon;
revoke all on function public.set_accent(text) from public, anon;
revoke all on function public.ensure_profile() from public, anon;
revoke all on function public.join_queue(text, text) from public, anon;

grant execute on function public.set_gender(text) to authenticated;
grant execute on function public.set_pref_gender(text) to authenticated;
grant execute on function public.set_accent(text) to authenticated;
grant execute on function public.ensure_profile() to authenticated;
grant execute on function public.join_queue(text, text) to authenticated;
