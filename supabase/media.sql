alter table public.messages add column if not exists kind text not null default 'text';
alter table public.messages add column if not exists media_path text;

alter table public.messages drop constraint if exists messages_body_check;
alter table public.messages drop constraint if exists messages_kind_check;
alter table public.messages drop constraint if exists messages_payload_check;

alter table public.messages
  add constraint messages_kind_check check (kind in ('text', 'image', 'audio'));

alter table public.messages
  add constraint messages_payload_check check (
    (kind = 'text' and char_length(btrim(body)) between 1 and 1000 and media_path is null)
    or (kind in ('image', 'audio') and media_path is not null and char_length(body) <= 200)
  );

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

  if new.kind in ('image', 'audio') and (
    select count(*)
    from public.messages
    where sender_id = new.sender_id
      and kind in ('image', 'audio')
      and created_at > now() - interval '1 day'
  ) >= 20 then
    raise exception 'slow down';
  end if;

  return new;
end;
$$;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'chat-media',
  'chat-media',
  false,
  2097152,
  array['image/jpeg', 'image/png', 'image/webp', 'audio/webm', 'audio/mp4', 'audio/ogg', 'audio/mpeg', 'audio/wav']
)
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

insert into storage.buckets (id, name, public)
values ('web', 'web', true)
on conflict (id) do update set public = true;

drop policy if exists chat_media_read on storage.objects;
create policy chat_media_read on storage.objects
  for select to authenticated
  using (
    bucket_id = 'chat-media'
    and public.is_participant(((storage.foldername(name))[1])::uuid)
  );

drop policy if exists chat_media_insert on storage.objects;
create policy chat_media_insert on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'chat-media'
    and public.can_send(((storage.foldername(name))[1])::uuid)
  );
