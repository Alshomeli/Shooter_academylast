-- An assignment belongs to the player's registered age category. The separate
-- goalkeeper training group never confers access to unrelated player records.
create or replace function internal.coach_has_player(p_staff_id text, p_player_id text)
returns boolean language sql stable security definer set search_path='' as $$
  select exists (
    select 1 from public.staff actor
    join public.staff lead_coach on lead_coach.id =
      case when actor.coach_kind='assistant' then actor.supervising_coach_id else actor.id end
    join public.players p on p.id=p_player_id and p.archived_at is null
    join public.teams t on t.id=p.team_id and t.category_kind='team' and t.status='active'
    where actor.id=p_staff_id and actor.role='coach' and actor.status='active'
      and lead_coach.role='coach' and lead_coach.status='active'
      and ((lead_coach.coach_kind='team' and t.coach_id=lead_coach.id)
        or (lead_coach.coach_kind='goalkeeper' and t.goalkeeper_coach_id=lead_coach.id
            and internal.is_goalkeeper(p.position)))
  );
$$;

create or replace function internal.get_my_coach_team_ids()
returns text[] language sql stable security definer set search_path='' as $$
  select coalesce(array_agg(distinct t.id),array[]::text[])
  from public.staff actor
  join public.staff lead_coach on lead_coach.id =
    case when actor.coach_kind='assistant' then actor.supervising_coach_id else actor.id end
  join public.teams t on t.status='active' and (
    (lead_coach.coach_kind='team' and t.category_kind='team' and t.coach_id=lead_coach.id)
    or (lead_coach.coach_kind='goalkeeper' and t.goalkeeper_coach_id=lead_coach.id))
  where actor.user_id=(select auth.uid()) and actor.role='coach' and actor.status='active'
    and lead_coach.role='coach' and lead_coach.status='active';
$$;

-- Deletion by a direct coach goes through the verified Edge Function only.
-- Prevent clients from reassigning a document, rewriting a path, or linking a
-- registration object to another player. Registration promotion runs as owner.
drop policy if exists delete_player_documents_authorized on public.player_documents;
drop policy if exists player_documents_delete_manager_only on public.player_documents;
drop policy if exists player_documents_delete_manager_guard on public.player_documents;
create policy delete_player_documents_authorized on public.player_documents
  for delete to authenticated using ((select internal.has_role(array['manager'])));
alter policy update_player_documents_authorized on public.player_documents
  using ((select internal.has_role(array['manager'])))
  with check ((select internal.has_role(array['manager'])));
create policy staff_document_path_integrity on public.player_documents as restrictive
  for insert to authenticated with check (
    (select internal.has_role(array['manager'])) or
    (player_id is not null and player_id <> 'applications'
     and split_part(file_path,'/',1)=player_id and file_path ~ '^[^/]+/[^/]+$'
     and split_part(file_path,'/',2) not in ('.','..'))
  );

-- Preserve registration cleanup and rollback of a caller's own unattached upload.
-- No direct staff removal or overwriting of attached objects via Storage.
drop policy if exists player_documents_storage_delete_manager_guard on storage.objects;
drop policy if exists player_documents_storage_delete_manager_only on storage.objects;
drop policy if exists delete_player_documents_bucket_authorized on storage.objects;
create policy delete_player_documents_bucket_authorized on storage.objects
  for delete to authenticated using (
    bucket_id='player-documents' and (
      (select internal.has_role(array['manager'])) or
      (owner_id=(select auth.uid())::text and split_part(name,'/',1)<>'applications'
       and ((select internal.has_role(array['receptionist'])) or
            ((select internal.has_role(array['coach'])) and internal.is_coach_of_player(split_part(name,'/',1))))
       and not exists(select 1 from public.player_documents d where d.file_path=objects.name))
    )
  );
alter policy update_player_documents_bucket_authorized on storage.objects
  using (bucket_id='player-documents' and (select internal.has_role(array['manager'])))
  with check (bucket_id='player-documents' and (select internal.has_role(array['manager'])));
