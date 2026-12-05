alter table public.participants
  add column if not exists last_read_at timestamptz;

create or replace function public.can_send(p_conversation uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (
    select 1 from public.participants
    where conversation_id = p_conversation
      and user_id = auth.uid()
  )
  and not exists (
    select 1
    from public.participants other
    join public.blocks b
      on (b.blocker_id = auth.uid() and b.blocked_id = other.user_id)
      or (b.blocker_id = other.user_id and b.blocked_id = auth.uid())
    where other.conversation_id = p_conversation
      and other.user_id <> auth.uid()
  );
$$;

create or replace function public.mark_read(p_conversation uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.participants
  set last_read_at = now()
  where conversation_id = p_conversation
    and user_id = auth.uid();
end;
$$;

create or replace function public.my_threads()
returns table (
  conversation_id uuid,
  peer_code text,
  topic_id text,
  mode text,
  saved boolean,
  last_body text,
  unread integer
)
language sql
security definer
set search_path = public
as $$
  select
    p.conversation_id,
    pr.code,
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
        and m.sender_id is distinct from auth.uid()
        and m.created_at > coalesce(p.last_read_at, '-infinity'::timestamptz)
    )
  from public.participants p
  join public.conversations c on c.id = p.conversation_id
  join public.participants other
    on other.conversation_id = p.conversation_id
   and other.user_id <> p.user_id
  join public.profiles pr on pr.id = other.user_id
  where p.user_id = auth.uid()
    and not exists (
      select 1 from public.blocks b
      where (b.blocker_id = auth.uid() and b.blocked_id = other.user_id)
         or (b.blocker_id = other.user_id and b.blocked_id = auth.uid())
    )
  order by coalesce(
    (
      select max(m.created_at)
      from public.messages m
      where m.conversation_id = p.conversation_id
    ),
    p.joined_at
  ) desc
  limit 40;
$$;

create or replace function public.limit_messages()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if (
    select count(*)
    from public.messages
    where sender_id = new.sender_id
      and created_at > now() - interval '10 seconds'
  ) >= 6 then
    raise exception 'slow down';
  end if;
  if (
    select count(*)
    from public.messages
    where sender_id = new.sender_id
      and created_at > now() - interval '1 minute'
  ) >= 30 then
    raise exception 'slow down';
  end if;
  return new;
end;
$$;

drop trigger if exists messages_rate_limit on public.messages;
create trigger messages_rate_limit
  before insert on public.messages
  for each row
  execute function public.limit_messages();

revoke all on function public.mark_read(uuid) from public, anon;
revoke all on function public.my_threads() from public, anon;
revoke all on function public.limit_messages() from public, anon;
grant execute on function public.mark_read(uuid) to authenticated;
grant execute on function public.my_threads() to authenticated;
