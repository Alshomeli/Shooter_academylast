-- Opt-in only: install the staging worker before enabling enforcement.
create table internal.studio_video_enforcement (
  singleton boolean primary key check (singleton),
  enabled boolean not null default false
);
insert into internal.studio_video_enforcement(singleton) values (true);
revoke all on internal.studio_video_enforcement from public, anon, authenticated;

create table internal.studio_video_verifications (
  draft_id uuid not null references public.academy_content_drafts(id) on delete cascade,
  draft_version integer not null check (draft_version > 0),
  object_id uuid not null,
  object_version text not null check (btrim(object_version) <> ''),
  duration_ms integer not null check (duration_ms between 1 and 45000),
  checked_at timestamptz not null default now(),
  primary key (draft_id, draft_version, object_id, object_version)
);
alter table internal.studio_video_verifications enable row level security;
revoke all on internal.studio_video_verifications from public, anon, authenticated;

-- Trusted verifier calls this before downloading. Do not accept URLs or paths from clients.
create function public.get_studio_video_verification_target(p_draft uuid)
returns table (path text, draft_version integer, object_id uuid, object_version text)
language sql security definer set search_path = '' stable
as $$
  select o.name, d.version, o.id, o.version
  from public.academy_content_drafts d
  join storage.objects o
    on o.bucket_id='academy-content' and o.name=d.payload->>'video_path'
  where d.id=p_draft and d.kind='video' and d.archived_at is null
    and o.version is not null and btrim(o.version)<>''
    and o.name ~ '[.]mp4$';
$$;
revoke all on function public.get_studio_video_verification_target(uuid) from public, anon, authenticated;
grant execute on function public.get_studio_video_verification_target(uuid) to service_role;

create function public.record_studio_video_verification(p_draft uuid,p_draft_version integer,p_object uuid,p_object_version text,p_duration_ms integer)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare current_id uuid; current_version text; current_path text;
begin
  if p_duration_ms is null or p_duration_ms not between 1 and 45000 then return false; end if;
  -- Lock in the same draft-then-object order used during publication.
  select d.payload->>'video_path' into current_path from public.academy_content_drafts d
  where d.id=p_draft and d.version=p_draft_version and d.kind='video' and d.archived_at is null for update;
  if not found or current_path is null or current_path !~ '[.]mp4$' then return false; end if;
  select o.id,o.version into current_id,current_version from storage.objects o
  where o.bucket_id='academy-content' and o.name=current_path for share;
  if not found or current_version is null or btrim(current_version)=''
    or current_id is distinct from p_object or current_version is distinct from p_object_version then return false; end if;

  insert into internal.studio_video_verifications(draft_id,draft_version,object_id,object_version,duration_ms)
  values(p_draft,p_draft_version,p_object,p_object_version,p_duration_ms)
  on conflict(draft_id,draft_version,object_id,object_version) do update set duration_ms=excluded.duration_ms, checked_at=now();
  return true;
end $$;
revoke all on function public.record_studio_video_verification(uuid,integer,uuid,text,integer) from public, anon, authenticated;
grant execute on function public.record_studio_video_verification(uuid,integer,uuid,text,integer) to service_role;

create function internal.require_studio_video_verification()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare v_draft_version integer; v_object_id uuid; v_object_version text; video_path text;
begin
  if new.kind <> 'video' or not exists (select 1 from internal.studio_video_enforcement where singleton and enabled) then return new; end if;
  video_path := nullif(btrim(new.payload->>'video_path'),'');
  if video_path is null then return new; end if; -- existing linked video is unchanged
  select d.version into v_draft_version from public.academy_content_drafts d
    where d.id=new.id and d.kind='video' and d.archived_at is null and d.payload=new.payload and d.sort_order=new.sort_order for update;
  if found and video_path ~ '[.]mp4$' then
    select o.id,o.version into v_object_id,v_object_version from storage.objects o
      where o.bucket_id='academy-content' and o.name=video_path for share;
  end if;
  if v_object_id is null or v_object_version is null or not exists (
    select 1 from internal.studio_video_verifications v where v.draft_id=new.id
      and v.draft_version=v_draft_version and v.object_id=v_object_id and v.object_version=v_object_version
  ) then
    raise exception 'Uploaded video must pass server verification before publishing' using errcode='55000';
  end if;
  return new;
end $$;
revoke all on function internal.require_studio_video_verification() from public, anon, authenticated;

create trigger studio_video_verification_guard before insert or update on public.academy_content_public
for each row execute function internal.require_studio_video_verification();

-- Browser uploads already use unique names and upsert:false. Leave images untouched.
-- Trusted storage maintenance must not replace a published video in place either.
create policy studio_video_objects_are_append_only on storage.objects as restrictive
for update to authenticated
using (bucket_id <> 'academy-content' or name !~ '[.]mp4$')
with check (bucket_id <> 'academy-content' or name !~ '[.]mp4$');
create policy studio_video_objects_cannot_be_removed_by_browser on storage.objects as restrictive
for delete to authenticated
using (bucket_id <> 'academy-content' or name !~ '[.]mp4$');
