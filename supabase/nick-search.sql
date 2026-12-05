-- PULSE: поиск по нику и прямой чат.

create or replace function public.search_users(p_query text)
returns table (nickname text, code text)
language sql
security definer
set search_path = public
stable
as $$
  select p.nickname, p.code
  from public.profiles p
  where auth.uid() is not null
    and p.nickname is not null
    and p.id <> auth.uid()
    and char_length(btrim(coalesce(p_query, ''))) >= 2
    and p.nickname ilike '%' || btrim(p_query) || '%'
    and not exists (
      select 1 from public.blocks b
      where (b.blocker_id = auth.uid() and b.blocked_id = p.id)
         or (b.blocker_id = p.id and b.blocked_id = auth.uid())
    )
  order by
    case when lower(p.nickname) = lower(btrim(p_query)) then 0 else 1 end,
    p.nickname
  limit 8;
$$;

create or replace function public.start_chat(p_nickname text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  target uuid;
  conv uuid;
begin
  if me is null then
    raise exception 'not authenticated';
  end if;

  if btrim(coalesce(p_nickname, '')) = '' then
    raise exception 'not found';
  end if;

  select p.id into target
  from public.profiles p
  where lower(p.nickname) = lower(btrim(p_nickname))
  limit 1;

  if target is null then
    raise exception 'not found';
  end if;

  if target = me then
    raise exception 'self';
  end if;

  if exists (
    select 1 from public.blocks b
    where (b.blocker_id = me and b.blocked_id = target)
       or (b.blocker_id = target and b.blocked_id = me)
  ) then
    raise exception 'blocked';
  end if;

  select p.conversation_id into conv
  from public.participants p
  join public.participants other
    on other.conversation_id = p.conversation_id
   and other.user_id <> p.user_id
  where p.user_id = me
    and other.user_id = target
  order by p.joined_at desc
  limit 1;

  if conv is not null then
    update public.participants
    set left_at = null
    where conversation_id = conv and user_id in (me, target);
    return conv;
  end if;

  insert into public.conversations (mode, topic_id)
  values ('free', null)
  returning id into conv;

  insert into public.participants (conversation_id, user_id)
  values (conv, me), (conv, target);

  return conv;
end;
$$;

revoke all on function public.search_users(text) from public, anon;
revoke all on function public.start_chat(text) from public, anon;
grant execute on function public.search_users(text) to authenticated;
grant execute on function public.start_chat(text) to authenticated;
