-- PULSE: anonymous queue, chat, blocks, reports.
-- Applied with the Supabase management API. Safe to re-run.

create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  code text not null unique,
  recovery_code text not null unique,
  age_ok boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.queue (
  user_id uuid primary key references auth.users (id) on delete cascade,
  mode text not null check (mode in ('free', 'topic')),
  topic_id text,
  matched_conversation_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (
    (mode = 'free' and topic_id is null)
    or (
      mode = 'topic'
      and topic_id in (
        'anime', 'cinema', 'games', 'books', 'mind',
        'tech', 'travel', 'sport', 'humor', 'flirt'
      )
    )
  )
);

create table if not exists public.conversations (
  id uuid primary key default gen_random_uuid(),
  mode text not null check (mode in ('free', 'topic')),
  topic_id text,
  created_at timestamptz not null default now()
);

create table if not exists public.participants (
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  saved boolean not null default false,
  left_at timestamptz,
  joined_at timestamptz not null default now(),
  primary key (conversation_id, user_id)
);

create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  sender_id uuid references auth.users (id) on delete set null,
  body text not null check (char_length(body) between 1 and 1000),
  created_at timestamptz not null default now()
);

create table if not exists public.blocks (
  blocker_id uuid not null references auth.users (id) on delete cascade,
  blocked_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  check (blocker_id <> blocked_id)
);

create table if not exists public.reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid not null references auth.users (id) on delete cascade,
  reported_id uuid references auth.users (id) on delete set null,
  conversation_id uuid references public.conversations (id) on delete set null,
  reason text not null check (char_length(reason) between 1 and 80),
  created_at timestamptz not null default now()
);

create index if not exists messages_conversation_created_idx
  on public.messages (conversation_id, created_at);

create index if not exists queue_waiting_idx
  on public.queue (mode, topic_id, created_at);

alter table public.messages replica identity full;
alter table public.queue replica identity full;
alter table public.participants replica identity full;

create or replace function public.make_token(len int)
returns text
language plpgsql
as $$
declare
  alphabet text := 'abcdefghjkmnpqrstuvwxyz23456789';
  result text := '';
  i int;
begin
  for i in 1..len loop
    result := result || substr(alphabet, 1 + floor(random() * length(alphabet))::int, 1);
  end loop;
  return result;
end;
$$;

create or replace function public.ensure_profile()
returns table (code text, recovery_code text, age_ok boolean)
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
  select p.code, p.recovery_code, p.age_ok
  from public.profiles p
  where p.id = me;
end;
$$;

create or replace function public.accept_age()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'not authenticated';
  end if;
  update public.profiles set age_ok = true where id = auth.uid();
end;
$$;

create or replace function public.leave_queue()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from public.queue where user_id = auth.uid();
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
  where q.user_id <> me
    and q.matched_conversation_id is null
    and q.updated_at > now() - interval '45 seconds'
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
  for update skip locked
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

create or replace function public.set_saved(p_conversation uuid, p_saved boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.participants
  set saved = p_saved
  where conversation_id = p_conversation
    and user_id = auth.uid();
  if not found then
    raise exception 'not a participant';
  end if;
end;
$$;

create or replace function public.leave_conversation(p_conversation uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.participants
  set left_at = coalesce(left_at, now())
  where conversation_id = p_conversation
    and user_id = auth.uid();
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
  select user_id into other
  from public.participants
  where conversation_id = p_conversation
    and user_id <> auth.uid()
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
  where conversation_id = p_conversation
    and user_id = auth.uid();
end;
$$;

create or replace function public.report_peer(p_conversation uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  other uuid;
begin
  if p_reason is null or char_length(btrim(p_reason)) = 0 then
    raise exception 'reason required';
  end if;

  select user_id into other
  from public.participants
  where conversation_id = p_conversation
    and user_id <> auth.uid()
  limit 1;

  if other is null then
    raise exception 'not a participant';
  end if;

  insert into public.reports (reporter_id, reported_id, conversation_id, reason)
  values (auth.uid(), other, p_conversation, left(btrim(p_reason), 80));
end;
$$;

create or replace function public.my_contacts()
returns table (
  conversation_id uuid,
  peer_code text,
  topic_id text,
  mode text,
  last_body text
)
language sql
security definer
set search_path = public
as $$
  select
    p.conversation_id,
    pr.code,
    c.topic_id,
    c.mode,
    (
      select m.body
      from public.messages m
      where m.conversation_id = p.conversation_id
      order by m.created_at desc
      limit 1
    )
  from public.participants p
  join public.conversations c on c.id = p.conversation_id
  join public.participants other
    on other.conversation_id = p.conversation_id
   and other.user_id <> p.user_id
  join public.profiles pr on pr.id = other.user_id
  where p.user_id = auth.uid()
    and p.saved
    and not exists (
      select 1 from public.blocks b
      where (b.blocker_id = auth.uid() and b.blocked_id = other.user_id)
         or (b.blocker_id = other.user_id and b.blocked_id = auth.uid())
    )
  order by p.joined_at desc;
$$;

create or replace function public.conversation_meta(p_conversation uuid)
returns table (
  peer_code text,
  topic_id text,
  mode text,
  saved boolean,
  peer_left boolean
)
language sql
security definer
set search_path = public
as $$
  select pr.code, c.topic_id, c.mode, me.saved, other.left_at is not null
  from public.participants me
  join public.conversations c on c.id = me.conversation_id
  join public.participants other
    on other.conversation_id = me.conversation_id
   and other.user_id <> me.user_id
  join public.profiles pr on pr.id = other.user_id
  where me.conversation_id = p_conversation
    and me.user_id = auth.uid();
$$;

revoke all on function public.make_token(int) from public;
revoke all on function public.ensure_profile() from public, anon;
revoke all on function public.accept_age() from public, anon;
revoke all on function public.leave_queue() from public, anon;
revoke all on function public.join_queue(text, text) from public, anon;
revoke all on function public.set_saved(uuid, boolean) from public, anon;
revoke all on function public.leave_conversation(uuid) from public, anon;
revoke all on function public.block_peer(uuid) from public, anon;
revoke all on function public.report_peer(uuid, text) from public, anon;
revoke all on function public.my_contacts() from public, anon;
revoke all on function public.conversation_meta(uuid) from public, anon;

grant execute on function public.ensure_profile() to authenticated;
grant execute on function public.accept_age() to authenticated;
grant execute on function public.leave_queue() to authenticated;
grant execute on function public.join_queue(text, text) to authenticated;
grant execute on function public.set_saved(uuid, boolean) to authenticated;
grant execute on function public.leave_conversation(uuid) to authenticated;
grant execute on function public.block_peer(uuid) to authenticated;
grant execute on function public.report_peer(uuid, text) to authenticated;
grant execute on function public.my_contacts() to authenticated;
grant execute on function public.conversation_meta(uuid) to authenticated;

alter table public.profiles enable row level security;
alter table public.queue enable row level security;
alter table public.conversations enable row level security;
alter table public.participants enable row level security;
alter table public.messages enable row level security;
alter table public.blocks enable row level security;
alter table public.reports enable row level security;

drop policy if exists profiles_select_own on public.profiles;
create policy profiles_select_own on public.profiles
  for select to authenticated
  using (id = auth.uid());

drop policy if exists queue_select_own on public.queue;
create policy queue_select_own on public.queue
  for select to authenticated
  using (user_id = auth.uid());

create or replace function public.is_participant(p_conversation uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (
    select 1 from public.participants
    where conversation_id = p_conversation and user_id = auth.uid()
  );
$$;

create or replace function public.can_send(p_conversation uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (
    select 1 from public.participants
    where conversation_id = p_conversation
      and user_id = auth.uid()
  )
  and not exists (
    select 1
    from public.participants other
    join public.blocks b
      on (b.blocker_id = auth.uid() and b.blocked_id = other.user_id)
      or (b.blocker_id = other.user_id and b.blocked_id = auth.uid())
    where other.conversation_id = p_conversation
      and other.user_id <> auth.uid()
  );
$$;

revoke all on function public.is_participant(uuid) from public, anon;
revoke all on function public.can_send(uuid) from public, anon;
grant execute on function public.is_participant(uuid) to authenticated;
grant execute on function public.can_send(uuid) to authenticated;

drop policy if exists conversations_select_member on public.conversations;
create policy conversations_select_member on public.conversations
  for select to authenticated
  using (public.is_participant(id));

drop policy if exists participants_select_member on public.participants;
create policy participants_select_member on public.participants
  for select to authenticated
  using (user_id = auth.uid() or public.is_participant(conversation_id));

drop policy if exists messages_select_member on public.messages;
create policy messages_select_member on public.messages
  for select to authenticated
  using (public.is_participant(conversation_id));

drop policy if exists messages_insert_member on public.messages;
create policy messages_insert_member on public.messages
  for insert to authenticated
  with check (sender_id = auth.uid() and public.can_send(conversation_id));

drop policy if exists reports_select_own on public.reports;
create policy reports_select_own on public.reports
  for select to authenticated
  using (reporter_id = auth.uid());

revoke all on public.profiles, public.queue, public.conversations, public.participants, public.messages, public.blocks, public.reports from anon, public;
grant select on public.profiles, public.queue, public.conversations, public.participants, public.messages, public.reports to authenticated;
grant insert on public.messages to authenticated;

do $$
begin
  alter publication supabase_realtime add table public.messages;
exception when duplicate_object then null;
end $$;

do $$
begin
  alter publication supabase_realtime add table public.queue;
exception when duplicate_object then null;
end $$;

do $$
begin
  alter publication supabase_realtime add table public.participants;
exception when duplicate_object then null;
end $$;
