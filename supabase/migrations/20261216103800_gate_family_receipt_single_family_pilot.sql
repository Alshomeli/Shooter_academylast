-- Default closed. A single row can name at most one active parent record.
-- Only database administrators manage the row; never expose it via the Data API.
create table internal.family_receipt_pilot (
  singleton boolean primary key default true check (singleton),
  enabled boolean not null default false,
  parent_id text references public.parents(id) on delete set null
);
alter table internal.family_receipt_pilot enable row level security;
revoke all on internal.family_receipt_pilot from public, anon, authenticated, service_role;
insert into internal.family_receipt_pilot default values;

-- Only visibility of the caller's own eligibility is exposed.
create function public.family_receipt_pilot_eligible()
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1
    from internal.family_receipt_pilot pilot
    join public.parents p on p.id = pilot.parent_id
    where pilot.enabled and p.status = 'active' and p.user_id = (select auth.uid())
  );
$$;
revoke all on function public.family_receipt_pilot_eligible() from public, anon, authenticated, service_role;
grant execute on function public.family_receipt_pilot_eligible() to authenticated;

create function internal.family_receipt_pilot_upload_allowed()
returns boolean language sql stable security definer set search_path = ''
as $$
  select public.family_receipt_pilot_eligible() or exists (
    select 1 from public.family_payment_receipts fr
    join public.parents p on p.user_id = fr.parent_user_id and p.status = 'active'
    where fr.parent_user_id = (select auth.uid())
      and fr.status in ('needs_info', 'rejected')
  );
$$;
revoke all on function internal.family_receipt_pilot_upload_allowed() from public, anon, authenticated, service_role;
grant execute on function internal.family_receipt_pilot_upload_allowed() to authenticated;

-- The existing permissive owner policy and correction RPC still verify the owner.
-- Family namespace only; ordinary individual receipts and documents are unchanged.
create policy family_receipt_pilot_storage_insert on storage.objects
as restrictive for insert to authenticated with check (
  bucket_id <> 'payment-proofs'
  or split_part(name, '/', 2) <> 'family'
  or (
    split_part(name, '/', 1) = (select auth.uid())::text
    and (select internal.family_receipt_pilot_upload_allowed())
  )
);

create function internal.require_family_receipt_pilot()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  -- Serialize admission against a concurrent change of the pilot switch.
  -- This also guards receipt creation from already uploaded files.
  perform 1
  from internal.family_receipt_pilot pilot
  join public.parents p on p.id = pilot.parent_id
  where pilot.enabled and p.status = 'active'
    and p.user_id = (select auth.uid()) and p.user_id = new.parent_user_id
  for share of pilot;
  if not found then
    raise exception 'New family receipt submissions are not available' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function internal.require_family_receipt_pilot() from public, anon, authenticated, service_role;
create trigger require_family_receipt_pilot
before insert on public.family_payment_receipts
for each row execute function internal.require_family_receipt_pilot();
