-- A discarded draft remains recoverable; media, rows, and revision history remain intact.
alter table public.academy_content_drafts add column archived_at timestamptz;

-- Clients may keep using the old draft API, but cannot bypass archive/restore validation.
revoke insert, update on public.academy_content_drafts from authenticated;
grant insert (id,kind,payload,sort_order,version,updated_at,updated_by),
      update (id,kind,payload,sort_order,version,updated_at,updated_by)
on public.academy_content_drafts to authenticated;

create function public.set_academy_content_archived(content_id uuid, expected_version integer, archived boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare item public.academy_content_drafts;
begin
  if internal.has_role(array['manager']) is distinct from true then
    raise exception 'Manager access required' using errcode='42501';
  end if;
  if archived is null then raise exception 'Archive state required' using errcode='22004'; end if;
  select * into item from public.academy_content_drafts where id=content_id for update;
  if not found then raise exception 'Content not found'; end if;
  if item.version is distinct from expected_version then
    raise exception 'Content changed; reload before discarding or restoring';
  end if;
  if item.kind='contact' then raise exception 'Shared contact content cannot be discarded or restored' using errcode='55000'; end if;
  if exists(select 1 from public.academy_content_public where id=content_id) then
    raise exception 'Currently published content cannot be discarded or restored' using errcode='55000';
  end if;
  if archived = (item.archived_at is not null) then return; end if;
  perform set_config('app.content_action',case when archived then 'archived' else 'restored' end,true);
  update public.academy_content_drafts
    set archived_at=case when archived then now() else null end
    where id=content_id;
  perform set_config('app.content_action','',true);
end $$;
revoke all on function public.set_academy_content_archived(uuid,integer,boolean) from public, anon, authenticated;
grant execute on function public.set_academy_content_archived(uuid,integer,boolean) to authenticated;

-- Cover direct snapshot writes as well as the normal publish RPC. Both this
-- guard and the archive RPC serialize on the same draft row.
create function internal.guard_public_content_archive() returns trigger
language plpgsql security definer set search_path = '' as $$
declare discarded_at timestamptz;
begin
  select archived_at into discarded_at from public.academy_content_drafts where id=new.id for update;
  if discarded_at is not null then
    raise exception 'Restore archived content before publishing' using errcode='55000';
  end if;
  return new;
end $$;
revoke all on function internal.guard_public_content_archive() from public, anon, authenticated;
create trigger content_public_archive_guard before insert or update on public.academy_content_public
for each row execute function internal.guard_public_content_archive();

create or replace function public.publish_academy_content(content_id uuid, expected_version integer, visible boolean)
returns void language plpgsql security invoker set search_path = '' as $$
declare item public.academy_content_drafts;
begin
  if not internal.has_role(array['manager']) then raise exception 'Manager access required' using errcode='42501'; end if;
  select * into item from public.academy_content_drafts where id=content_id for update;
  if not found then raise exception 'Content not found'; end if;
  if item.version is distinct from expected_version then raise exception 'Content changed; reload before publishing'; end if;
  if item.archived_at is not null then raise exception 'Restore archived content before publishing' using errcode='55000'; end if;
  if visible then
    if item.kind <> 'contact' and nullif(btrim(item.payload->>'title'),'') is null then raise exception 'Title required'; end if;
    if item.kind in ('gallery','coach') and coalesce(nullif(item.payload->>'image_path',''),nullif(item.payload->>'image','')) is null then raise exception 'Image required'; end if;
    if item.kind='video' and coalesce(nullif(item.payload->>'video_path',''),nullif(item.payload->>'video','')) is null then raise exception 'Video required'; end if;
    insert into public.academy_content_public(id,kind,payload,sort_order,published_at)
    values(item.id,item.kind,item.payload,item.sort_order,now())
    on conflict(id) do update set payload=excluded.payload,sort_order=excluded.sort_order,published_at=excluded.published_at;
  else delete from public.academy_content_public where id=content_id;
  end if;
  perform set_config('app.content_action',case when visible then 'published' else 'hidden' end,true);
  update public.academy_content_drafts set updated_at=now() where id=content_id;
  perform set_config('app.content_action','',true);
end $$;
