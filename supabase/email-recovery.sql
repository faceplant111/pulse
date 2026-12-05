-- PULSE: почта для восстановления, отказ от пробного периода.

alter table public.profiles
  add column if not exists contact_email text;

create unique index if not exists profiles_contact_email_key
  on public.profiles (lower(contact_email))
  where contact_email is not null;

-- Пробный период больше не выдаём.
revoke all on function public.start_plus_trial() from authenticated;

-- Почта: проверяем формат, пишем и в профиль, и в адрес входа.
create or replace function public.set_contact_email(p_email text)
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

  clean := lower(btrim(coalesce(p_email, '')));

  if clean !~ '^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$' then
    raise exception 'bad email';
  end if;

  perform public.ensure_profile();

  begin
    update public.profiles
    set contact_email = clean,
        login_email = clean
    where id = me;
  exception
    when unique_violation then
      raise exception 'email taken';
  end;

  return clean;
end;
$$;

revoke all on function public.set_contact_email(text) from public, anon;
grant execute on function public.set_contact_email(text) to authenticated;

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
  plan_until timestamptz,
  chat_bg_path text,
  contact_email text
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
           p.chat_bg, p.plan_until, p.chat_bg_path, p.contact_email
    from public.profiles p where p.id = me;
    return;
  end if;

  return query
  select p.code, null::text, p.age_ok, p.nickname, false, p.code_confirmed,
         p.gender, p.pref_gender, p.accent,
         case when public.plan_active(p.plan, p.plan_until) then 'plus' else 'free' end,
         p.chat_bg, p.plan_until, p.chat_bg_path, p.contact_email
  from public.profiles p where p.id = me;
end;
$$;

revoke all on function public.ensure_profile() from public, anon;
grant execute on function public.ensure_profile() to authenticated, service_role;
