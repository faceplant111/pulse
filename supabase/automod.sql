-- PULSE: авто-модерация жалоб и защита поиска от ботов.

-- 1. Жалобы: статусы и автоматика.
alter table public.reports add column if not exists status text not null default 'open';
alter table public.reports add column if not exists auto boolean not null default false;
alter table public.reports add column if not exists handled_at timestamptz;
alter table public.reports add column if not exists handled_by uuid;
alter table public.reports add column if not exists note text;

alter table public.profiles add column if not exists suspended_until timestamptz;
alter table public.profiles add column if not exists search_count integer not null default 0;

create table if not exists public.moderation_log (
  id bigserial primary key,
  user_id uuid,
  action text not null,
  reason text,
  actor text not null default 'auto',
  created_at timestamptz not null default now()
);

alter table public.moderation_log enable row level security;
drop policy if exists moderation_log_admin on public.moderation_log;
create policy moderation_log_admin on public.moderation_log
  for select to authenticated
  using (public.am_i_admin());

revoke all on public.moderation_log from anon, public;
grant select on public.moderation_log to authenticated;

-- Авто-разбор: 3 разных жалобы за 7 дней → пауза 24 часа, 6 → бан.
create or replace function public.auto_moderate()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  reporters int;
  is_admin_target boolean;
begin
  select coalesce(p.is_admin, false) into is_admin_target
  from public.profiles p where p.id = new.reported_id;

  select count(distinct r.reporter_id) into reporters
  from public.reports r
  where r.reported_id = new.reported_id
    and r.created_at > now() - interval '7 days';

  if is_admin_target then
    return new;
  end if;

  if reporters >= 6 then
    update public.profiles
    set banned_at = now(),
        ban_reason = 'автоматически: 6 разных жалоб за неделю'
    where id = new.reported_id and banned_at is null;

    update public.reports
    set status = 'actioned', auto = true, handled_at = now()
    where reported_id = new.reported_id and status = 'open';

    insert into public.moderation_log (user_id, action, reason, actor)
    values (new.reported_id, 'ban', '6+ разных жалоб за 7 дней', 'auto');
  elsif reporters >= 3 then
    update public.profiles
    set suspended_until = greatest(coalesce(suspended_until, now()), now() + interval '24 hours')
    where id = new.reported_id;

    insert into public.moderation_log (user_id, action, reason, actor)
    values (new.reported_id, 'suspend', '3+ разных жалобы за 7 дней, пауза 24 часа', 'auto');
  end if;

  return new;
end;
$$;

drop trigger if exists reports_auto_moderate on public.reports;
create trigger reports_auto_moderate
  after insert on public.reports
  for each row execute function public.auto_moderate();

-- Пауза блокирует очередь и поиск, но не чтение.
create or replace function public.is_suspended(p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((select suspended_until > now() from public.profiles where id = p_user), false);
$$;

revoke all on function public.is_suspended(uuid) from public, anon;
grant execute on function public.is_suspended(uuid) to authenticated, service_role;

-- 2. Защита поиска: первый и каждый 10-й требуют решение задачи.
create table if not exists public.search_challenges (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  salt text not null,
  difficulty integer not null default 5,
  used boolean not null default false,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '10 minutes'
);

alter table public.search_challenges enable row level security;
revoke all on public.search_challenges from anon, public;

create or replace function public.request_search()
returns table (need boolean, challenge_id uuid, salt text, difficulty integer)
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  n integer;
begin
  if me is null then
    raise exception 'not authenticated';
  end if;

  select search_count + 1 into n from public.profiles where id = me;

  if n is null then
    raise exception 'profile missing';
  end if;

  if n = 1 or (n % 10) = 1 then
    insert into public.search_challenges (user_id, salt, difficulty)
    values (me, encode(extensions.gen_random_bytes(8), 'hex'), 5)
    returning id, salt into challenge_id, salt;

    return query select true, challenge_id, salt, 5;
    return;
  end if;

  update public.profiles set search_count = n where id = me;
  return query select false, null::uuid, null::text, null::integer;
end;
$$;

create or replace function public.confirm_search(p_id uuid, p_nonce text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  row_challenge public.search_challenges;
  hash text;
begin
  if me is null then
    raise exception 'not authenticated';
  end if;

  select * into row_challenge
  from public.search_challenges
  where id = p_id and user_id = me and used = false
  for update;

  if row_challenge.id is null then
    return false;
  end if;

  if row_challenge.expires_at < now() then
    return false;
  end if;

  hash := encode(extensions.digest(row_challenge.salt || coalesce(p_nonce, ''), 'sha256'), 'hex');

  if left(hash, row_challenge.difficulty) <> repeat('0', row_challenge.difficulty) then
    return false;
  end if;

  update public.search_challenges set used = true where id = p_id;
  update public.profiles set search_count = search_count + 1 where id = me;
  return true;
end;
$$;

revoke all on function public.request_search() from public, anon;
revoke all on function public.confirm_search(uuid, text) from public, anon;
grant execute on function public.request_search() to authenticated;
grant execute on function public.confirm_search(uuid, text) to authenticated;

-- 3. Пауза учитывается в очереди, поиске по нику и сообщениях.
create or replace function public.guard_suspended()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is not null and public.is_suspended(auth.uid()) then
    raise exception 'suspended';
  end if;
end;
$$;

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

-- 4. Админка: полный список с авто-статусами и действиями.
drop function if exists public.admin_list_reports();

create function public.admin_list_reports()
returns table (
  id uuid, reason text, created_at timestamptz,
  reporter_nick text, reported_nick text, reported_id uuid,
  reported_banned boolean, reported_admin boolean,
  status text, auto boolean, suspended boolean, reports_count integer
)
language sql
security definer
set search_path = public
as $$
  select r.id, r.reason, r.created_at, rp.nickname, dp.nickname, r.reported_id,
         dp.banned_at is not null, coalesce(dp.is_admin, false),
         r.status, r.auto, coalesce(dp.suspended_until > now(), false),
         (select count(distinct r2.reporter_id)::integer from public.reports r2
          where r2.reported_id = r.reported_id and r2.created_at > now() - interval '7 days')
  from public.reports r
  left join public.profiles rp on rp.id = r.reporter_id
  left join public.profiles dp on dp.id = r.reported_id
  where public.am_i_admin()
  order by r.created_at desc
  limit 200;
$$;

revoke all on function public.admin_list_reports() from public, anon;
grant execute on function public.admin_list_reports() to authenticated;

-- Действия админа по жалобе.
create or replace function public.admin_resolve(p_report uuid, p_action text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  target uuid;
begin
  if not public.am_i_admin() then
    raise exception 'not admin';
  end if;
  if p_action not in ('dismiss', 'ban', 'suspend', 'unban', 'unsuspend') then
    raise exception 'bad action';
  end if;

  select reported_id into target from public.reports where id = p_report;
  if target is null then
    raise exception 'report not found';
  end if;

  if p_action = 'ban' then
    update public.profiles set banned_at = now(), ban_reason = 'решение модератора'
    where id = target and coalesce(is_admin, false) = false;
    insert into public.moderation_log (user_id, action, reason, actor)
    values (target, 'ban', 'решение модератора', 'admin');
  elsif p_action = 'unban' then
    update public.profiles set banned_at = null, ban_reason = null where id = target;
    insert into public.moderation_log (user_id, action, reason, actor)
    values (target, 'unban', 'снято модератором', 'admin');
  elsif p_action = 'suspend' then
    update public.profiles
    set suspended_until = now() + interval '24 hours'
    where id = target and coalesce(is_admin, false) = false;
    insert into public.moderation_log (user_id, action, reason, actor)
    values (target, 'suspend', 'пауза 24 часа', 'admin');
  elsif p_action = 'unsuspend' then
    update public.profiles set suspended_until = null where id = target;
    insert into public.moderation_log (user_id, action, reason, actor)
    values (target, 'unsuspend', 'пауза снята', 'admin');
  end if;

  update public.reports
  set status = case when p_action = 'dismiss' then 'dismissed' else 'actioned' end,
      handled_at = now(),
      handled_by = auth.uid()
  where reported_id = target and status = 'open';
end;
$$;

revoke all on function public.admin_resolve(uuid, text) from public, anon;
grant execute on function public.admin_resolve(uuid, text) to authenticated;
