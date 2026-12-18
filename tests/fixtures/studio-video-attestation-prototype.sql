-- Prototype only. Do not apply to a shared database without the verified media worker.
create table internal.studio_video_attestations (
  draft_id uuid not null references public.academy_content_drafts(id) on delete cascade,
  draft_version integer not null,
  object_id uuid not null,
  object_version text not null check (btrim(object_version) <> ''),
  duration_ms integer not null check (duration_ms between 1 and 45000),
  primary key (draft_id, draft_version, object_id, object_version)
);

alter table internal.studio_video_attestations enable row level security;
revoke all on table internal.studio_video_attestations from public, anon, authenticated;

create function internal.require_studio_video_attestation()
returns trigger language plpgsql security definer
set search_path = '' as $$
declare
  media_path text;
  checked_draft_version integer;
  media_id uuid;
  media_version text;
begin
  if new.kind <> 'video' then return new; end if;
  media_path := nullif(btrim(new.payload->>'video_path'), '');
  if media_path is null then return new; end if; -- linked videos retain current behavior

  select d.version into checked_draft_version
    from public.academy_content_drafts as d
    where d.id = new.id and d.kind = 'video'
      and (d.payload->>'video_path') = (new.payload->>'video_path')
    for update;

  if found then
    select o.id, o.version into media_id, media_version
      from storage.objects as o
      where o.bucket_id = 'academy-content' and o.name = media_path
      for share;
  end if;

  if media_id is null or media_version is null or not exists (
    select 1 from internal.studio_video_attestations as att
    where att.draft_id = new.id and att.draft_version = checked_draft_version
      and att.object_id = media_id and att.object_version = media_version
  ) then
    raise exception 'Uploaded video must pass server verification before publishing'
      using errcode = '55000';
  end if;

  return new;
end;
$$;

revoke all on function internal.require_studio_video_attestation() from public, anon, authenticated;
create trigger studio_video_attestation_guard
before insert or update on public.academy_content_public
for each row execute function internal.require_studio_video_attestation();
