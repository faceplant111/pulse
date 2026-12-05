-- PULSE: обязательный никнейм + показ ника собеседника.
-- Безопасно запускать повторно.

alter table public.profiles
  add column if not exists nickname text;

create unique index if not exists profiles_nickname_lower_unique
  on public.profiles (lower(nickname))
  where nickname is not null;

create or replace function public.set_nickname(p_nickname text)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  clean text;
begin
  if me is null then
    raise exception 'not authenticated';
  end if;

  clean := regexp_replace(btrim(coalesce(p_nickname, '')), '\s+', ' ', 'g');

  if char_length(clean) < 3 or char_length(clean) > 24 then
    raise exception 'nickname length';
  end if;

  if clean !~ '^[A-Za-zА-Яа-яЁё0-9 _-]+$' then
    raise exception 'nickname symbols';
  end if;

  begin
    update public.profiles set nickname = clean where id = me;
  exception
    when unique_violation then
      raise exception 'nickname taken';
  end;

  return clean;
end;
$$;

drop function if exists public.ensure_profile();

create function public.ensure_profile()
returns table (code text, recovery_code text, age_ok boolean, nickname text)
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  new_code text;
  new_recovery text;
begin
  if me is null then
    raise exception 'not authenticated';
  end if;

  if not exists (select 1 from public.profiles where id = me) then
    loop
      new_code := (array['kestrel','harbor','quartz','cedar','flint','north','ember','willow','maple','otter'])[1 + floor(random() * 10)::int]
        || '-' || substr(md5(random()::text), 1, 4);
      new_recovery := public.make_token(20);
      exit when not exists (
        select 1 from public.profiles p
        where p.code = new_code or p.recovery_code = new_recovery
      );
    end loop;

    insert into public.profiles (id, code, recovery_code)
    values (me, new_code, new_recovery);
  end if;

  return query
  select p.code, p.recovery_code, p.age_ok, p.nickname
  from public.profiles p
  where p.id = me;
end;
$$;

drop function if exists public.conversation_meta(uuid);

create function public.conversation_meta(p_conversation uuid)
returns table (
  peer_code text,
  peer_nickname text,
  topic_id text,
  mode text,
  saved boolean,
  peer_left boolean
)
language sql
security definer
set search_path = public
as $$
  select pr.code, pr.nickname, c.topic_id, c.mode, me.saved, other.left_at is not null
  from public.participants me
  join public.conversations c on c.id = me.conversation_id
  join public.participants other
    on other.conversation_id = me.conversation_id
   and other.user_id <> me.user_id
  join public.profiles pr on pr.id = other.user_id
  where me.conversation_id = p_conversation
    and me.user_id = auth.uid();
$$;

drop function if exists public.my_threads();

create function public.my_threads()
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
        and m.sender_id is distinct from auth.uid()
        and m.created_at > coalesce(p.last_read_at, '-infinity'::timestamptz)
    )
  from public.participants p
  join public.conversations c on c.id = p.conversation_id
  join public.participants other
    on other.conversation_id = p.conversation_id
   and other.user_id <> p.user_id
  join public.profiles pr on pr.id = other.user_id
  where p.user_id = auth.uid()
    and not exists (
      select 1 from public.blocks b
      where (b.blocker_id = auth.uid() and b.blocked_id = other.user_id)
         or (b.blocker_id = other.user_id and b.blocked_id = auth.uid())
    )
  order by coalesce(
    (
      select max(m.created_at)
      from public.messages m
      where m.conversation_id = p.conversation_id
    ),
    p.joined_at
  ) desc
  limit 40;
$$;

-- join_queue: не пускать в поиск без ника и согласия 18+.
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
  elsif topic is null or topic not in (
    'anime', 'cinema', 'games', 'books', 'mind',
    'tech', 'travel', 'sport', 'humor', 'flirt'
  ) then
    raise exception 'bad topic';
  end if;

  perform public.ensure_profile();

  select (p.age_ok and p.nickname is not null) into ready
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

revoke all on function public.set_nickname(text) from public, anon;
grant execute on function public.set_nickname(text) to authenticated;

revoke all on function public.ensure_profile() from public, anon;
revoke all on function public.conversation_meta(uuid) from public, anon;
revoke all on function public.my_threads() from public, anon;
revoke all on function public.join_queue(text, text) from public, anon;

grant execute on function public.ensure_profile() to authenticated;
grant execute on function public.conversation_meta(uuid) to authenticated;
grant execute on function public.my_threads() to authenticated;
grant execute on function public.join_queue(text, text) to authenticated;
