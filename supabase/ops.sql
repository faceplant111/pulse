-- PULSE: события, антиспам, админка жалоб.

-- 1. События для воронки.
create table if not exists public.events (
  id bigserial primary key,
  user_id uuid references auth.users (id) on delete set null,
  kind text not null,
  meta jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists events_kind_created_idx on public.events (kind, created_at desc);

alter table public.events enable row level security;

drop policy if exists events_insert_own on public.events;
create policy events_insert_own on public.events
  for insert to authenticated
  with check (user_id = auth.uid());

revoke all on public.events from anon, public;
grant insert on public.events to authenticated;
grant select on public.events to service_role;

create or replace function public.track(p_kind text, p_meta jsonb default '{}'::jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    return;
  end if;
  if p_kind is null or char_length(p_kind) > 40 then
    return;
  end if;

  insert into public.events (user_id, kind, meta)
  values (auth.uid(), lower(p_kind), coalesce(p_meta, '{}'::jsonb));
end;
$$;

revoke all on function public.track(text, jsonb) from public, anon;
grant execute on function public.track(text, jsonb) to authenticated;

-- 2. Админ.
alter table public.profiles add column if not exists is_admin boolean not null default false;

create or replace function public.am_i_admin()
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select coalesce((select is_admin from public.profiles where id = auth.uid()), false);
$$;

create or replace function public.admin_list_reports()
returns table (
  id uuid,
  reason text,
  created_at timestamptz,
  reporter_nick text,
  reported_nick text,
  reported_id uuid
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
    r.reported_id
  from public.reports r
  left join public.profiles rp on rp.id = r.reporter_id
  left join public.profiles dp on dp.id = r.reported_id
  where public.am_i_admin()
  order by r.created_at desc
  limit 200;
$$;

create or replace function public.admin_block(p_user uuid)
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

  insert into public.blocks (blocker_id, blocked_id)
  values (auth.uid(), p_user)
  on conflict do nothing;

  delete from public.queue where user_id = p_user;
end;
$$;

revoke all on function public.am_i_admin() from public, anon;
revoke all on function public.admin_list_reports() from public, anon;
revoke all on function public.admin_block(uuid) from public, anon;
grant execute on function public.am_i_admin() to authenticated;
grant execute on function public.admin_list_reports() to authenticated;
grant execute on function public.admin_block(uuid) to authenticated;

-- 3. Антиспам: ссылки и повторы.
create or replace function public.limit_messages()
returns trigger
language plpgsql
set search_path = public
as $$
begin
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

revoke all on function public.limit_messages() from public, anon;
