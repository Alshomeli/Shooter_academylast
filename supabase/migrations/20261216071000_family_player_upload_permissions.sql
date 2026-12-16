-- Use Storage's authenticated owner, never an uploader supplied in a form.
-- A transferred player, disabled account, staff account or unrelated applicant
-- cannot inherit a family's right to remove an upload.
create function internal.my_family_uploads()
returns table (document_id uuid, player_id text, file_path text)
language sql stable security definer set search_path = '' as $$
  select d.id, d.player_id, d.file_path
  from public.parents pa
  join public.players p on p.parent_id = pa.id and p.archived_at is null
  join public.player_documents d on d.player_id = p.id
  join storage.objects o on o.bucket_id = 'player-documents'
    and o.name = d.file_path and o.owner_id = pa.user_id::text
  where pa.user_id = (select auth.uid()) and pa.status = 'active'
    and not exists (select 1 from public.staff s where s.user_id = (select auth.uid()))
    and not exists (select 1 from public.payment_proofs pp where pp.proof_path = d.file_path)
    and not exists (select 1 from public.family_payment_receipts f where f.proof_path = d.file_path)
    and (
      (split_part(d.file_path, '/', 1) = p.id and p.id <> 'applications'
        and d.file_path ~ '^[^/]+/[^/]+$' and split_part(d.file_path,'/',2) not in ('.','..'))
      or exists (
        select 1 from public.registration_documents r
        join public.registration_children c on c.id = r.child_id and c.application_id = r.application_id
        join public.registration_applications a on a.id = r.application_id
        where r.storage_path = d.file_path and r.approved_player_id = p.id
          and c.approved_player_id = p.id and a.approved_parent_id = pa.id
          and a.applicant_user_id = pa.user_id and a.status = 'approved'
          and split_part(d.file_path,'/',1) = 'applications'
          and split_part(d.file_path,'/',2) = a.id::text
          and split_part(d.file_path,'/',3) = c.id::text
      )
    );
$$;

create function public.my_family_uploads()
returns table (document_id uuid, player_id text, file_path text)
language sql stable security invoker set search_path = '' as $$
  select * from internal.my_family_uploads();
$$;
revoke all on function internal.my_family_uploads(), public.my_family_uploads() from public, anon;
grant execute on function internal.my_family_uploads(), public.my_family_uploads() to authenticated;

-- Keep direct DELETE denied. Family uploads require a currently linked player
-- and object ownership even if the client bypasses the upload form.
create policy family_active_player_upload on storage.objects as restrictive
  for insert to authenticated with check (
    bucket_id <> 'player-documents' or split_part(name,'/',1) = 'applications'
    or (select internal.current_user_role()) is distinct from 'parent'
    or (owner_id = (select auth.uid())::text and name ~ '^[^/]+/[^/]+$'
      and exists (select 1 from public.players p join public.parents pa on pa.id=p.parent_id
        where p.id=split_part(objects.name,'/',1) and p.archived_at is null
          and pa.status='active' and pa.user_id=(select auth.uid())))
  );

-- Avoid a recursive RLS check: Storage reads also consult player_documents.
create function internal.owns_player_object(p_path text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from storage.objects o where o.bucket_id='player-documents'
    and o.name=p_path and o.owner_id=(select auth.uid())::text);
$$;
revoke all on function internal.owns_player_object(text) from public, anon;
grant execute on function internal.owns_player_object(text) to authenticated;

alter policy parent_document_path_integrity on public.player_documents with check (
  not (select internal.has_role(array['parent'])) or
  (internal.is_parent_of_player(player_id) and split_part(file_path,'/',1)=player_id
    and file_category in ('photo','document')
    and exists (select 1 from public.players p where p.id=player_id and p.archived_at is null)
    and internal.owns_player_object(file_path))
);

-- After removal by the verified function, do not leave a broken attachment
-- on the approved application. Never remove the application or child.
create function internal.detach_deleted_player_upload()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if current_user = 'service_role' and pg_trigger_depth() = 1 and not exists (
    select 1 from storage.objects o where o.bucket_id='player-documents' and o.name=old.file_path
  ) then
    delete from public.registration_documents r
    using public.registration_children c
    where r.storage_path=old.file_path and r.approved_player_id=old.player_id
      and r.child_id=c.id and r.application_id=c.application_id
      and c.approved_player_id=old.player_id and r.application_id::text=split_part(old.file_path,'/',2)
      and r.child_id::text=split_part(old.file_path,'/',3);
  end if;
  return old;
end;
$$;
revoke all on function internal.detach_deleted_player_upload() from public, anon, authenticated;
create trigger detach_deleted_player_upload after delete on public.player_documents
  for each row when (old.file_path like 'applications/%')
  execute function internal.detach_deleted_player_upload();
