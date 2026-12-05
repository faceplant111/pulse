-- PULSE: короны админов и аватарки.

alter table public.profiles add column if not exists avatar_path text;

-- Аватар: приватный бакет, читать может любой вошедший (нужно, чтобы видеть собеседника),
-- писать — только в свою папку.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', false, 2097152, array['image/jpeg','image/png','image/webp'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists avatars_read on storage.objects;
create policy avatars_read on storage.objects
  for select to authenticated
  using (bucket_id = 'avatars');

drop policy if exists avatars_write on storage.objects;
create policy avatars_write on storage.objects
  for insert to authenticated
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists avatars_update on storage.objects;
create policy avatars_update on storage.objects
  for update to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists avatars_delete on storage.objects;
create policy avatars_delete on storage.objects
  for delete to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);

create or replace function public.set_avatar(p_path text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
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

  update public.profiles set avatar_path = p_path where id = me;
end;
$$;

revoke all on function public.set_avatar(text) from public, anon;
grant execute on function public.set_avatar(text) to authenticated;

-- Профиль: отдаём админский флаг и аватар.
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
  contact_email text,
  is_admin boolean,
  avatar_path text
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
           p.chat_bg, p.plan_until, p.chat_bg_path, p.contact_email,
           p.is_admin, p.avatar_path
    from public.profiles p where p.id = me;
    return;
  end if;

  return query
  select p.code, null::text, p.age_ok, p.nickname, false, p.code_confirmed,
         p.gender, p.pref_gender, p.accent,
         case when public.plan_active(p.plan, p.plan_until) then 'plus' else 'free' end,
         p.chat_bg, p.plan_until, p.chat_bg_path, p.contact_email,
         p.is_admin, p.avatar_path
  from public.profiles p where p.id = me;
end;
$$;

revoke all on function public.ensure_profile() from public, anon;
grant execute on function public.ensure_profile() to authenticated, service_role;

-- Мета диалога: корона и аватар собеседника.
drop function if exists public.conversation_meta(uuid);

create function public.conversation_meta(p_conversation uuid)
returns table (
  peer_code text,
  peer_nickname text,
  topic_id text,
  mode text,
  saved boolean,
  peer_left boolean,
  peer_admin boolean,
  peer_avatar_path text
)
language sql
security definer
set search_path = public
as $$
  select pr.code, pr.nickname, c.topic_id, c.mode, me.saved, other.left_at is not null,
         pr.is_admin, pr.avatar_path
  from public.participants me
  join public.conversations c on c.id = me.conversation_id
  join public.participants other
    on other.conversation_id = me.conversation_id
   and other.user_id <> me.user_id
  join public.profiles pr on pr.id = other.user_id
  where me.conversation_id = p_conversation
    and me.user_id = auth.uid();
$$;

revoke all on function public.conversation_meta(uuid) from public, anon;
grant execute on function public.conversation_meta(uuid) to authenticated;

-- Список чатов: тоже с короной и аватаром.
drop function if exists public.my_threads();

create function public.my_threads()
returns table (
  conversation_id uuid,
  peer_code text,
  peer_nickname text,
  topic_id text,
  mode text,
  saved boolean,
  last_body text,
  unread integer,
  peer_admin boolean,
  peer_avatar_path text
)
language sql
security definer
set search_path = public
as $$
  with me as (
    select auth.uid() as id
  ),
  my_plan as (
    select case when public.plan_active(p.plan, p.plan_until) then 1 else 0 end as plus
    from public.profiles p, me
    where p.id = me.id
  )
  select
    p.conversation_id,
    pr.code,
    pr.nickname,
    c.topic_id,
    c.mode,
    p.saved,
    (
      select m.body
      from public.messages m
      where m.conversation_id = p.conversation_id
      order by m.created_at desc
      limit 1
    ),
    (
      select count(*)::integer
      from public.messages m
      where m.conversation_id = p.conversation_id
        and m.sender_id is distinct from me.id
        and m.created_at > coalesce(p.last_read_at, '-infinity'::timestamptz)
    ),
    pr.is_admin,
    pr.avatar_path
  from public.participants p
  join public.conversations c on c.id = p.conversation_id
  join public.participants other
    on other.conversation_id = p.conversation_id
   and other.user_id <> p.user_id
  join public.profiles pr on pr.id = other.user_id
  cross join me
  where p.user_id = me.id
    and not exists (
      select 1 from public.blocks b
      where (b.blocker_id = me.id and b.blocked_id = other.user_id)
         or (b.blocker_id = other.user_id and b.blocked_id = me.id)
    )
  order by coalesce(
    (
      select max(m.created_at)
      from public.messages m
      where m.conversation_id = p.conversation_id
    ),
    p.joined_at
  ) desc
  limit (select case when plus = 1 then 100 else 20 end from my_plan);
$$;

revoke all on function public.my_threads() from public, anon;
grant execute on function public.my_threads() to authenticated;
