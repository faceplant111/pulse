-- PULSE: свой фон чата из загруженной фотографии (Plus).

alter table public.profiles
  add column if not exists chat_bg_path text;

alter table public.profiles drop constraint if exists profiles_chat_bg_check;
alter table public.profiles add constraint profiles_chat_bg_check
  check (chat_bg in ('default','aurora','nebula','sunset','emerald','graphite','noir','custom'));

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('chat-bg', 'chat-bg', false, 3145728, array['image/jpeg','image/png','image/webp'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists chat_bg_read on storage.objects;
create policy chat_bg_read on storage.objects
  for select to authenticated
  using (
    bucket_id = 'chat-bg'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists chat_bg_insert on storage.objects;
create policy chat_bg_insert on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'chat-bg'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists chat_bg_delete on storage.objects;
create policy chat_bg_delete on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'chat-bg'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

-- Выбор своего фона: только Plus и только свой файл.
create or replace function public.set_chat_bg_custom(p_path text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  active boolean;
begin
  if me is null then
    raise exception 'not authenticated';
  end if;

  if p_path is null or p_path = '' then
    raise exception 'bad path';
  end if;

  if split_part(p_path, '/', 1) <> me::text then
    raise exception 'bad path';
  end if;

  perform public.ensure_profile();

  select public.plan_active(plan, plan_until) into active
  from public.profiles where id = me;

  if active is not true then
    raise exception 'plus required';
  end if;

  update public.profiles
  set chat_bg = 'custom',
      chat_bg_path = p_path
  where id = me;
end;
$$;

revoke all on function public.set_chat_bg_custom(text) from public, anon;
grant execute on function public.set_chat_bg_custom(text) to authenticated;

-- Профиль отдаёт путь к своему фону.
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
  chat_bg_path text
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
           p.chat_bg, p.plan_until, p.chat_bg_path
    from public.profiles p where p.id = me;
    return;
  end if;

  return query
  select p.code, null::text, p.age_ok, p.nickname, false, p.code_confirmed,
         p.gender, p.pref_gender, p.accent,
         case when public.plan_active(p.plan, p.plan_until) then 'plus' else 'free' end,
         p.chat_bg, p.plan_until, p.chat_bg_path
  from public.profiles p where p.id = me;
end;
$$;

revoke all on function public.ensure_profile() from public, anon;
grant execute on function public.ensure_profile() to authenticated, service_role;
