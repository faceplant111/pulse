-- PULSE beta: Plus всем бесплатно + приглашения, счётчик очереди, удаление сообщения,
-- статистика для админки, подписки на уведомления, исключение недавних собеседников.

-- 1. Plus бесплатно на время беты.
create or replace function public.has_plus(p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select true;
$$;

revoke all on function public.has_plus(uuid) from public, anon;
grant execute on function public.has_plus(uuid) to authenticated, service_role;

-- 2. Приглашения по коду.
create or replace function public.invite_code()
returns text
language sql
security definer
set search_path = public
stable
as $$
  select p.code from public.profiles p where p.id = auth.uid();
$$;

create or replace function public.start_chat_by_code(p_code text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  target uuid;
  target_nick text;
begin
  if me is null then raise exception 'not authenticated'; end if;
  if public.is_suspended(me) then raise exception 'suspended'; end if;
  if exists (select 1 from public.profiles where id = me and banned_at is not null) then
    raise exception 'banned';
  end if;

  select p.id, p.nickname into target, target_nick
  from public.profiles p
  where lower(p.code) = lower(btrim(coalesce(p_code, '')))
    and p.banned_at is null
  limit 1;

  if target is null then raise exception 'not found'; end if;
  if target = me then raise exception 'self'; end if;
  if target_nick is null then raise exception 'not found'; end if;

  return public.start_chat(target_nick);
end;
$$;

revoke all on function public.invite_code() from public, anon;
revoke all on function public.start_chat_by_code(text) from public, anon;
grant execute on function public.invite_code() to authenticated;
grant execute on function public.start_chat_by_code(text) to authenticated;

-- 3. Сколько людей сейчас ищет.
create or replace function public.queue_count()
returns integer
language sql
security definer
set search_path = public
as $$
  select count(*)::integer
  from public.queue q
  join public.profiles p on p.id = q.user_id
  where q.matched_conversation_id is null
    and q.updated_at > now() - interval '45 seconds'
    and p.banned_at is null
    and (p.suspended_until is null or p.suspended_until < now());
$$;

revoke all on function public.queue_count() from public, anon;
grant execute on function public.queue_count() to authenticated;

-- 4. Удалить своё сообщение в течение 30 секунд.
create or replace function public.delete_message(p_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  row_msg public.messages;
begin
  if me is null then raise exception 'not authenticated'; end if;

  select * into row_msg from public.messages where id = p_id;
  if row_msg.id is null then return false; end if;
  if row_msg.sender_id <> me then return false; end if;
  if row_msg.created_at < now() - interval '30 seconds' then return false; end if;

  delete from public.messages where id = p_id;
  return true;
end;
$$;

revoke all on function public.delete_message(uuid) from public, anon;
grant execute on function public.delete_message(uuid) to authenticated;

-- 5. Статистика для админки.
create or replace function public.admin_stats()
returns table (
  users_total integer,
  users_today integer,
  searches_today integer,
  matches_today integer,
  messages_today integer,
  reports_open integer,
  queue_now integer
)
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.am_i_admin() then
    raise exception 'not admin';
  end if;

  return query
  select
    (select count(*)::integer from public.profiles),
    (select count(*)::integer from public.profiles where created_at::date = current_date),
    (select count(*)::integer from public.events where kind = 'search_start' and created_at::date = current_date),
    (select count(*)::integer from public.events where kind = 'match' and created_at::date = current_date),
    (select count(*)::integer from public.messages where created_at::date = current_date),
    (select count(*)::integer from public.reports where status = 'open'),
    public.queue_count();
end;
$$;

revoke all on function public.admin_stats() from public, anon;
grant execute on function public.admin_stats() to authenticated;

-- 6. Подписки на push-уведомления.
create table if not exists public.push_subscriptions (
  id bigserial primary key,
  user_id uuid not null,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now()
);

alter table public.push_subscriptions enable row level security;

drop policy if exists push_own on public.push_subscriptions;
create policy push_own on public.push_subscriptions
  for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

revoke all on public.push_subscriptions from anon, public;
grant select, insert, delete on public.push_subscriptions to authenticated;

-- 7. Не показывать недавних собеседников (последние 3 диалога за сутки).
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
  my_banned timestamptz;
begin
  if me is null then raise exception 'not authenticated'; end if;
  if public.is_suspended(me) then raise exception 'suspended'; end if;
  if p_mode not in ('free', 'topic') then raise exception 'bad mode'; end if;

  topic := nullif(p_topic, '');
  if p_mode = 'free' then
    topic := null;
  elsif topic is null or topic not in ('anime','cinema','games','books','mind','humor','flirt') then
    raise exception 'bad topic';
  end if;

  perform public.ensure_profile();

  select (p.age_ok and p.nickname is not null and p.code_confirmed), p.gender, p.pref_gender, p.banned_at
  into ready, my_gender, my_pref, my_banned
  from public.profiles p where p.id = me;

  if my_banned is not null then raise exception 'banned'; end if;
  if ready is not true then raise exception 'profile incomplete'; end if;

  select q.matched_conversation_id into existing from public.queue q where q.user_id = me;
  if existing is not null then
    delete from public.queue where user_id = me;
    return existing;
  end if;

  delete from public.queue
  where updated_at < now() - interval '45 seconds' and matched_conversation_id is null;

  select q.user_id into partner
  from public.queue q
  join public.profiles pp on pp.id = q.user_id
  where q.user_id <> me
    and q.matched_conversation_id is null
    and q.updated_at > now() - interval '45 seconds'
    and pp.nickname is not null
    and pp.banned_at is null
    and (pp.suspended_until is null or pp.suspended_until < now())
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
    and not exists (
      select 1
      from public.participants mine
      join public.participants theirs
        on theirs.conversation_id = mine.conversation_id
       and theirs.user_id = q.user_id
      join public.conversations c on c.id = mine.conversation_id
      where mine.user_id = me
        and c.created_at > now() - interval '1 day'
      limit 1
    )
  order by case when public.has_plus(q.user_id) then 0 else 1 end, q.created_at
  for update of q skip locked
  limit 1;

  if partner is null then
    insert into public.queue (user_id, mode, topic_id, created_at, updated_at)
    values (me, p_mode, topic, now(), now())
    on conflict (user_id) do update
      set mode = excluded.mode, topic_id = excluded.topic_id, updated_at = now(),
          created_at = case when public.queue.mode is distinct from excluded.mode
              or public.queue.topic_id is distinct from excluded.topic_id
            then now() else public.queue.created_at end;
    return null;
  end if;

  insert into public.conversations (mode, topic_id) values (p_mode, topic) returning id into conv;
  insert into public.participants (conversation_id, user_id) values (conv, me), (conv, partner);
  update public.queue set matched_conversation_id = conv where user_id = partner;
  delete from public.queue where user_id = me;
  return conv;
end;
$$;
