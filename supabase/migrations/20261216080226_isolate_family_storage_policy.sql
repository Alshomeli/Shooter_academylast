-- A restrictive storage.objects policy is planned for INSERTs to every bucket.
-- Evaluating a private player column there prevents even receipt uploads.
-- Check the current parent's active linkage in internal, without column grants.
create function internal.is_active_family_player(p_player_id text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.players p
    join public.parents pa on pa.id = p.parent_id
    where p.id = p_player_id
      and p.archived_at is null
      and pa.status = 'active'
      and pa.user_id = (select auth.uid())
  );
$$;

revoke all on function internal.is_active_family_player(text) from public, anon;
grant execute on function internal.is_active_family_player(text) to authenticated;

alter policy family_active_player_upload on storage.objects with check (
  bucket_id <> 'player-documents'
  or split_part(name, '/', 1) = 'applications'
  or (select internal.current_user_role()) is distinct from 'parent'
  or (
    owner_id = (select auth.uid())::text
    and name ~ '^[^/]+/[^/]+$'
    and internal.is_active_family_player(split_part(name, '/', 1))
  )
);

alter policy parent_document_path_integrity on public.player_documents with check (
  not (select internal.has_role(array['parent'])) or (
    internal.is_active_family_player(player_id)
    and split_part(file_path, '/', 1) = player_id
    and file_category in ('photo', 'document')
    and internal.owns_player_object(file_path)
  )
);
