-- PULSE: код восстановления больше не хранится открытым текстом.
-- В базе лежит только sha256-хэш. Показывается код один раз, при создании или смене.

alter table public.profiles alter column recovery_code drop not null;
alter table public.profiles add column if not exists recovery_hash text;

create unique index if not exists profiles_recovery_hash_key
  on public.profiles (recovery_hash)
  where recovery_hash is not null;

update public.profiles
set recovery_hash = encode(extensions.digest(recovery_code, 'sha256'), 'hex')
where recovery_code is not null and recovery_hash is null;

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
      exit when not exists (
        select 1 from public.profiles p
        where p.code = new_code
           or p.recovery_hash = encode(extensions.digest(new_recovery, 'sha256'), 'hex')
      );
    end loop;

    insert into public.profiles (id, code, recovery_hash)
    values (me, new_code, encode(extensions.digest(new_recovery, 'sha256'), 'hex'));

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
  attempt int := 0;
begin
  if me is null then
    raise exception 'not authenticated';
  end if;

  perform public.ensure_profile();

  loop
    attempt := attempt + 1;
    new_code := public.make_token(20);
    begin
      update public.profiles
      set recovery_hash = encode(extensions.digest(new_code, 'sha256'), 'hex'),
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

revoke all on function public.ensure_profile() from public, anon;
revoke all on function public.rotate_recovery() from public, anon;
grant execute on function public.ensure_profile() to authenticated;
grant execute on function public.rotate_recovery() to authenticated;
