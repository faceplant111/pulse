-- PULSE: платежи и выдача Plus.

create table if not exists public.payments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users (id) on delete set null,
  provider text not null,
  external_id text,
  amount numeric(10, 2),
  currency text default 'USD',
  kind text not null default 'subscription',
  period_days int,
  raw jsonb,
  created_at timestamptz not null default now()
);

create unique index if not exists payments_provider_external_idx
  on public.payments (provider, external_id)
  where external_id is not null;

alter table public.payments enable row level security;

drop policy if exists payments_select_own on public.payments;
create policy payments_select_own on public.payments
  for select to authenticated
  using (user_id = auth.uid());

revoke all on public.payments from anon, public;
grant select on public.payments to authenticated;
grant select, insert, update, delete on public.payments to service_role;

-- Выдать Plus. Вызывается только сервисным ключом из вебхука.
create or replace function public.grant_plus(
  p_user uuid,
  p_days int,
  p_provider text,
  p_external_id text default null,
  p_amount numeric default null,
  p_raw jsonb default null
)
returns timestamptz
language plpgsql
security definer
set search_path = public
as $$
declare
  base timestamptz;
  until timestamptz;
begin
  if p_user is null then
    raise exception 'user required';
  end if;
  if p_days is null or p_days <= 0 or p_days > 400 then
    raise exception 'bad days';
  end if;

  select greatest(coalesce(plan_until, now()), now()) into base
  from public.profiles
  where id = p_user;

  if base is null then
    raise exception 'profile missing';
  end if;

  until := base + make_interval(days => p_days);

  update public.profiles
  set plan = 'plus',
      plan_until = until
  where id = p_user;

  insert into public.payments (user_id, provider, external_id, amount, currency, kind, period_days, raw)
  values (p_user, p_provider, p_external_id, p_amount, 'USD', 'subscription', p_days, p_raw)
  on conflict (provider, external_id) do nothing;

  return until;
end;
$$;

-- Отозвать Plus (например, возврат).
create or replace function public.revoke_plus(p_user uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.profiles
  set plan = 'free',
      plan_until = now()
  where id = p_user;
end;
$$;

revoke all on function public.grant_plus(uuid, int, text, text, numeric, jsonb) from public, anon, authenticated;
revoke all on function public.revoke_plus(uuid) from public, anon, authenticated;
grant execute on function public.grant_plus(uuid, int, text, text, numeric, jsonb) to service_role;
grant execute on function public.revoke_plus(uuid) to service_role;
