-- General availability is a separate, explicit mode. Existing installations
-- and the one-family pilot keep their current settings after this migration.
alter table internal.family_receipt_pilot
  add column allow_all_active_families boolean not null default false,
  add constraint family_receipt_pilot_one_mode
    check (not allow_all_active_families or parent_id is null);

create or replace function public.family_receipt_pilot_eligible()
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1
    from internal.family_receipt_pilot pilot
    cross join public.parents p
    where pilot.enabled and p.status = 'active' and p.user_id = (select auth.uid())
      and (pilot.allow_all_active_families or p.id = pilot.parent_id)
  );
$$;

create or replace function internal.require_family_receipt_pilot()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  -- The original RPC still validates sibling ownership, unpaid balances and billing period.
  perform 1
  from internal.family_receipt_pilot pilot
  cross join public.parents p
  where pilot.enabled and p.status = 'active'
    and p.user_id = (select auth.uid()) and p.user_id = new.parent_user_id
    and (pilot.allow_all_active_families or p.id = pilot.parent_id)
  for share of pilot;
  if not found then
    raise exception 'New family receipt submissions are not available' using errcode = '42501';
  end if;
  return new;
end;
$$;
