-- Browser cleanup of draft uploads can continue, but no non-manager may
-- delete a Storage object already attached to a saved player document.
-- Evaluate references independently of the caller's row-visibility policies.
create function internal.can_delete_uncommitted_player_object(p_path text)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select (select auth.uid()) is not null
    and exists (
      select 1 from storage.objects o
      where o.bucket_id = 'player-documents' and o.name = p_path
        and o.owner_id = (select auth.uid())::text
    )
    and not exists (select 1 from public.player_documents d where d.file_path = p_path)
    and not exists (
      select 1 from public.registration_documents r
      where r.storage_path = p_path and r.approved_player_id is not null
    )
$$;
revoke all on function internal.can_delete_uncommitted_player_object(text) from public, anon, authenticated;
grant execute on function internal.can_delete_uncommitted_player_object(text) to authenticated;

create policy player_saved_objects_delete_manager
on storage.objects as restrictive for delete to authenticated using (
  bucket_id <> 'player-documents'
  or (select internal.is_academy_admin())
  or internal.can_delete_uncommitted_player_object(name)
);

-- Do not remove the existing draft-cleanup policies. This additional check
-- binds any direct metadata deletion to an active manager identity.
create policy player_saved_document_rows_delete_manager
on public.player_documents as restrictive for delete to authenticated
using ((select internal.is_academy_admin()));
