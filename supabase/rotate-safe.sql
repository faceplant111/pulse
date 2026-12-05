-- Код восстановления можно менять: почта входа фиксируется один раз, меняется только пароль.

alter table public.profiles add column if not exists login_email text;

update public.profiles
set login_email = 'u_' || substr(recovery_hash, 1, 24) || '@example.com'
where login_email is null and recovery_hash is not null;

create unique index if not exists profiles_login_email_key
  on public.profiles (login_email)
  where login_email is not null;

create or replace function public.login_email_for(p_code text)
returns text
language sql
security definer
set search_path = public
as $$
  select p.login_email
  from public.profiles p
  where p.recovery_hash = encode(extensions.digest(lower(btrim(p_code)), 'sha256'), 'hex')
  limit 1;
$$;

drop function if exists public.ensure_profile();

create function public.ensure_profile()
returns table (code text, recovery_code text, age_ok boolean, nickname text, created boolean)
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
    select p.code, new_recovery, p.age_ok, p.nickname, true
    from public.profiles p where p.id = me;
    return;
  end if;

  return query
  select p.code, null::text, p.age_ok, p.nickname, false
  from public.profiles p where p.id = me;
end;
$$;

create or replace function public.rotate_recovery()
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  new_code text;
  new_hash text;
  attempt int := 0;
begin
  if me is null then
    raise exception 'not authenticated';
  end if;

  perform public.ensure_profile();

  loop
    attempt := attempt + 1;
    new_code := public.make_token(20);
    new_hash := encode(extensions.digest(new_code, 'sha256'), 'hex');
    begin
      update public.profiles
      set recovery_hash = new_hash,
          recovery_code = null
      where id = me;
      return new_code;
    exception
      when unique_violation then
        if attempt > 5 then
          raise exception 'try again';
        end if;
    end;
  end loop;
end;
$$;

revoke all on function public.login_email_for(text) from public;
grant execute on function public.login_email_for(text) to anon, authenticated, service_role;

revoke all on function public.ensure_profile() from public, anon;
revoke all on function public.rotate_recovery() from public, anon;
grant execute on function public.ensure_profile() to authenticated, service_role;
grant execute on function public.rotate_recovery() to authenticated, service_role;
