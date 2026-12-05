-- PULSE: фон чата видно обоим — если у собеседника Plus, его фон показывается и тебе.

-- Читать фон собеседника нужно обоим участникам.
drop policy if exists chat_bg_read on storage.objects;
create policy chat_bg_read on storage.objects
  for select to authenticated
  using (bucket_id = 'chat-bg');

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
  peer_avatar_path text,
  peer_chat_bg text,
  peer_chat_bg_path text,
  peer_has_plus boolean
)
language sql
security definer
set search_path = public
as $$
  select pr.code, pr.nickname, c.topic_id, c.mode, me.saved, other.left_at is not null,
         pr.is_admin, pr.avatar_path, pr.chat_bg, pr.chat_bg_path,
         public.has_plus(pr.id)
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
