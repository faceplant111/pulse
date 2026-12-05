-- PULSE: безопасность — настоящий бан, проверки участия, лимиты, чистка сигналов.

alter table public.profiles add column if not exists banned_at timestamptz;
alter table public.profiles add column if not exists ban_reason text;

-- Бан: админ убирает человека из продукта целиком, а не только из своей ленты.
create or replace function public.admin_ban(p_user uuid, p_reason text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.am_i_admin() then
    raise exception 'not admin';
  end if;
  if p_user is null or p_user = auth.uid() then
    raise exception 'bad user';
  end if;
  if exists (select 1 from public.profiles where id = p_user and is_admin) then
    raise exception 'cannot ban admin';
  end if;

  update public.profiles
  set banned_at = now(),
      ban_reason = left(coalesce(p_reason, 'нарушение правил'), 140)
  where id = p_user;

  delete from public.queue where user_id = p_user;
end;
$$;

create or replace function public.admin_unban(p_user uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.am_i_admin() then
    raise exception 'not admin';
  end if;
  update public.profiles set banned_at = null, ban_reason = null where id = p_user;
end;
$$;

revoke all on function public.admin_ban(uuid, text) from public, anon;
revoke all on function public.admin_unban(uuid) from public, anon;
grant execute on function public.admin_ban(uuid, text) to authenticated;
grant execute on function public.admin_unban(uuid) to authenticated;

-- Список жалоб: показываем и бан.
drop function if exists public.admin_list_reports();

create function public.admin_list_reports()
returns table (
  id uuid,
  reason text,
  created_at timestamptz,
  reporter_nick text,
  reported_nick text,
  reported_id uuid,
  reported_banned boolean
)
language sql
security definer
set search_path = public
as $$
  select
    r.id,
    r.reason,
    r.created_at,
    rp.nickname,
    dp.nickname,
    r.reported_id,
    dp.banned_at is not null
  from public.reports r
  left join public.profiles rp on rp.id = r.reporter_id
  left join public.profiles dp on dp.id = r.reported_id
  where public.am_i_admin()
  order by r.created_at desc
  limit 200;
$$;

revoke all on function public.admin_list_reports() from public, anon;
grant execute on function public.admin_list_reports() to authenticated;

-- Жалоба и блок: только участник диалога.
create or replace function public.report_peer(p_conversation uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  other uuid;
begin
  if auth.uid() is null then
    raise exception 'not authenticated';
  end if;
  if not exists (
    select 1 from public.participants
    where conversation_id = p_conversation and user_id = auth.uid()
  ) then
    raise exception 'not a participant';
  end if;
  if p_reason is null or char_length(btrim(p_reason)) = 0 then
    raise exception 'reason required';
  end if;

  select user_id into other
  from public.participants
  where conversation_id = p_conversation and user_id <> auth.uid()
  limit 1;

  if other is null then
    raise exception 'not a participant';
  end if;

  insert into public.reports (reporter_id, reported_id, conversation_id, reason)
  values (auth.uid(), other, p_conversation, left(btrim(p_reason), 80));
end;
$$;

create or replace function public.block_peer(p_conversation uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  other uuid;
begin
  if auth.uid() is null then
    raise exception 'not authenticated';
  end if;
  if not exists (
    select 1 from public.participants
    where conversation_id = p_conversation and user_id = auth.uid()
  ) then
    raise exception 'not a participant';
  end if;

  select user_id into other
  from public.participants
  where conversation_id = p_conversation and user_id <> auth.uid()
  limit 1;

  if other is null then
    raise exception 'not a participant';
  end if;

  insert into public.blocks (blocker_id, blocked_id)
  values (auth.uid(), other)
  on conflict do nothing;

  update public.participants
  set left_at = coalesce(left_at, now()),
      saved = false
  where conversation_id = p_conversation and user_id = auth.uid();
end;
$$;

-- Старт чата по нику: бан и лимит новых диалогов в час.
create or replace function public.start_chat(p_nickname text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  target uuid;
  conv uuid;
  recent int;
begin
  if me is null then
    raise exception 'not authenticated';
  end if;

  if exists (select 1 from public.profiles where id = me and banned_at is not null) then
    raise exception 'banned';
  end if;

  if btrim(coalesce(p_nickname, '')) = '' then
    raise exception 'not found';
  end if;

  select p.id into target
  from public.profiles p
  where lower(p.nickname) = lower(btrim(p_nickname))
    and p.banned_at is null
  limit 1;

  if target is null then
    raise exception 'not found';
  end if;
  if target = me then
    raise exception 'self';
  end if;

  if exists (
    select 1 from public.blocks b
    where (b.blocker_id = me and b.blocked_id = target)
       or (b.blocker_id = target and b.blocked_id = me)
  ) then
    raise exception 'blocked';
  end if;

  select p.conversation_id into conv
  from public.participants p
  join public.participants other
    on other.conversation_id = p.conversation_id
   and other.user_id <> p.user_id
  where p.user_id = me and other.user_id = target
  order by p.joined_at desc
  limit 1;

  if conv is not null then
    update public.participants
    set left_at = null
    where conversation_id = conv and user_id in (me, target);
    return conv;
  end if;

  select count(*) into recent
  from public.participants p
  join public.conversations c on c.id = p.conversation_id
  where p.user_id = me and c.created_at > now() - interval '1 hour';

  if recent >= 10 then
    raise exception 'slow down';
  end if;

  insert into public.conversations (mode, topic_id)
  values ('free', null)
  returning id into conv;

  insert into public.participants (conversation_id, user_id)
  values (conv, me), (conv, target);

  return conv;
end;
$$;

-- Очередь: бан не пускает и не подбирается в пару.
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

  select (p.age_ok and p.nickname is not null and p.code_confirmed), p.gender, p.pref_gender, p.banned_at
  into ready, my_gender, my_pref, my_banned
  from public.profiles p where p.id = me;

  if my_banned is not null then
    raise exception 'banned';
  end if;
  if ready is not true then
    raise exception 'profile incomplete';
  end if;

  select q.matched_conversation_id into existing
  from public.queue q where q.user_id = me;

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
    and pp.banned_at is null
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
    case when public.has_plus(q.user_id) then 0 else 1 end,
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

  update public.queue set matched_conversation_id = conv where user_id = partner;
  delete from public.queue where user_id = me;
  return conv;
end;
$$;

-- Сообщения: забаненный писать не может.
create or replace function public.limit_messages()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if exists (select 1 from public.profiles where id = new.sender_id and banned_at is not null) then
    raise exception 'banned';
  end if;

  if (
    select count(*) from public.messages
    where sender_id = new.sender_id
      and created_at > now() - interval '10 seconds'
  ) >= 6 then
    raise exception 'slow down';
  end if;

  if new.kind in ('image', 'audio') and (
    select count(*) from public.messages
    where sender_id = new.sender_id
      and kind in ('image', 'audio')
      and created_at > now() - interval '1 day'
  ) >= 20 then
    raise exception 'slow down';
  end if;

  if new.kind = 'text' then
    if (char_length(new.body) - char_length(replace(lower(new.body), 'http', ''))) / 4 > 2 then
      raise exception 'too many links';
    end if;
    if exists (
      select 1 from public.messages m
      where m.sender_id = new.sender_id
        and m.body = new.body
        and m.created_at > now() - interval '30 seconds'
    ) then
      raise exception 'duplicate';
    end if;
  end if;

  return new;
end;
$$;

-- Чистка старых сигналов звонка, чтобы таблица не росла бесконечно.
create or replace function public.prune_call_signals(p_conversation uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'not authenticated';
  end if;
  if not exists (
    select 1 from public.participants
    where conversation_id = p_conversation and user_id = auth.uid()
  ) then
    raise exception 'not a participant';
  end if;

  delete from public.call_signals
  where conversation_id = p_conversation
    and created_at < now() - interval '2 hours';
end;
$$;

revoke all on function public.prune_call_signals(uuid) from public, anon;
grant execute on function public.prune_call_signals(uuid) to authenticated;
