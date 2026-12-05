-- PULSE: голосовые звонки, подтверждение кода, новый список тем.

-- 1. Темы: убираем технологии, путешествия, спорт.
delete from public.queue
where topic_id in ('tech', 'travel', 'sport');

do $$
declare c record;
begin
  for c in
    select conname from pg_constraint
    where conrelid = 'public.queue'::regclass and contype = 'c'
  loop
    execute format('alter table public.queue drop constraint %I', c.conname);
  end loop;
end $$;

alter table public.queue add constraint queue_topic_check check (
  (mode = 'free' and topic_id is null)
  or (
    mode = 'topic'
    and topic_id in ('anime','cinema','games','books','mind','humor','flirt')
  )
);

-- 2. Подтверждение, что код записан.
alter table public.profiles
  add column if not exists code_confirmed boolean not null default false;

create or replace function public.confirm_code()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'not authenticated';
  end if;
  update public.profiles set code_confirmed = true where id = auth.uid();
end;
$$;

-- 3. Сигналы для голосовых звонков.
create table if not exists public.call_signals (
  id bigserial primary key,
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  sender_id uuid not null references auth.users (id) on delete cascade,
  kind text not null check (kind in ('offer','answer','ice','ring','accept','decline','bye')),
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists call_signals_conversation_idx
  on public.call_signals (conversation_id, created_at);

alter table public.call_signals enable row level security;

drop policy if exists call_signals_select on public.call_signals;
create policy call_signals_select on public.call_signals
  for select to authenticated
  using (public.is_participant(conversation_id));

drop policy if exists call_signals_insert on public.call_signals;
create policy call_signals_insert on public.call_signals
  for insert to authenticated
  with check (sender_id = auth.uid() and public.is_participant(conversation_id));

revoke all on public.call_signals from anon, public;
grant select, insert on public.call_signals to authenticated;
grant usage, select on sequence public.call_signals_id_seq to authenticated;

do $$
begin
  alter publication supabase_realtime add table public.call_signals;
exception when duplicate_object then null;
end $$;

create or replace function public.clear_call_signals(p_conversation uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_participant(p_conversation) then
    raise exception 'not a participant';
  end if;
  delete from public.call_signals
  where conversation_id = p_conversation
    and created_at < now() - interval '10 minutes';
end;
$$;

revoke all on function public.confirm_code() from public, anon;
revoke all on function public.clear_call_signals(uuid) from public, anon;
grant execute on function public.confirm_code() to authenticated;
grant execute on function public.clear_call_signals(uuid) to authenticated;

-- 4. Профиль отдаёт признак подтверждения кода.
drop function if exists public.ensure_profile();

create function public.ensure_profile()
returns table (code text, recovery_code text, age_ok boolean, nickname text, created boolean, code_confirmed boolean)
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
    select p.code, new_recovery, p.age_ok, p.nickname, true, p.code_confirmed
    from public.profiles p where p.id = me;
    return;
  end if;

  return query
  select p.code, null::text, p.age_ok, p.nickname, false, p.code_confirmed
  from public.profiles p where p.id = me;
end;
$$;

revoke all on function public.ensure_profile() from public, anon;
grant execute on function public.ensure_profile() to authenticated, service_role;

-- 5. Очередь: новый список тем.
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
  elsif topic is null or topic not in ('anime','cinema','games','books','mind','humor','flirt') then
    raise exception 'bad topic';
  end if;

  perform public.ensure_profile();

  select (p.age_ok and p.nickname is not null and p.code_confirmed) into ready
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

revoke all on function public.join_queue(text, text) from public, anon;
grant execute on function public.join_queue(text, text) to authenticated;
