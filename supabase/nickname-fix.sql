-- Исправление: ник и возраст нельзя записать, пока профиль не создан.

create or replace function public.set_nickname(p_nickname text)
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

  perform public.ensure_profile();

  clean := regexp_replace(btrim(coalesce(p_nickname, '')), '\s+', ' ', 'g');

  if char_length(clean) < 3 or char_length(clean) > 24 then
    raise exception 'nickname length';
  end if;

  if clean !~ '^[A-Za-zА-Яа-яЁё0-9 _-]+$' then
    raise exception 'nickname symbols';
  end if;

  begin
    update public.profiles set nickname = clean where id = me;
  exception
    when unique_violation then
      raise exception 'nickname taken';
  end;

  if not found then
    raise exception 'profile missing';
  end if;

  return clean;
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
  perform public.ensure_profile();
  update public.profiles set age_ok = true where id = auth.uid();
end;
$$;

revoke all on function public.set_nickname(text) from public, anon;
revoke all on function public.accept_age() from public, anon;
grant execute on function public.set_nickname(text) to authenticated;
grant execute on function public.accept_age() to authenticated;

delete from public.profiles where nickname like 'test!_%' escape '!';
