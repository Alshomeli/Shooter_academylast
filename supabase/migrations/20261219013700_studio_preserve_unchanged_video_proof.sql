-- Preserve an attestation across publication bookkeeping only. Never turn enforcement on.
create function internal.carry_studio_video_verification()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.kind = 'video'
     and old.archived_at is null and new.archived_at is null
     and new.payload is not distinct from old.payload
     and new.sort_order is not distinct from old.sort_order
     and current_setting('app.content_action', true) in ('published', 'hidden')
  then
    insert into internal.studio_video_verifications
      (draft_id, draft_version, object_id, object_version, duration_ms, checked_at)
    select v.draft_id, new.version, v.object_id, v.object_version, v.duration_ms, v.checked_at
    from internal.studio_video_verifications v
    where v.draft_id = old.id and v.draft_version = old.version
    on conflict (draft_id, draft_version, object_id, object_version) do nothing;
  end if;
  return new;
end $$;
revoke all on function internal.carry_studio_video_verification() from public, anon, authenticated;

create trigger carry_studio_video_verification
after update on public.academy_content_drafts
for each row execute function internal.carry_studio_video_verification();
