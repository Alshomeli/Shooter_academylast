-- Keep linked families on their existing login. This guards the existing
-- application write paths; it does not expose a separate identity lookup RPC.
create function internal.guard_existing_parent_registration_entry()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_key text;
begin
  -- Manager review and already approved records retain their present workflow.
  if v_uid is null or new.applicant_user_id is distinct from v_uid
     or new.status not in ('draft', 'pending', 'needs_info') then
    return new;
  end if;

  if new.registration_type = 'initial_onboarding' and exists (
    select 1 from public.parents p
    join public.players pl on pl.parent_id = p.id
    where p.user_id = v_uid and p.status = 'active' and pl.archived_at is null
  ) then
    raise exception 'REGISTRATION_USE_PARENT_PORTAL' using errcode = 'P0001';
  end if;

  -- Compare the national identifier, not the phone or name. Normalize only
  -- formatting and numeral forms, without treating distinct letter IDs as equal.
  v_key := lower(regexp_replace(translate(btrim(coalesce(new.parent_national_id, '')),
    '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹', '01234567890123456789'), '[[:space:]-]+', '', 'g'));
  if length(v_key) >= 8 and exists (
    select 1 from public.parents p
    join public.players pl on pl.parent_id = p.id
    where p.user_id is not null and p.user_id <> v_uid and p.status = 'active'
      and pl.archived_at is null
      and lower(regexp_replace(translate(btrim(coalesce(p.national_id, '')),
        '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹', '01234567890123456789'), '[[:space:]-]+', '', 'g')) = v_key
  ) then
    -- Do not reveal any stored account, family, or identification details.
    raise exception 'REGISTRATION_USE_PARENT_PORTAL' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

revoke all on function internal.guard_existing_parent_registration_entry() from public, anon, authenticated, service_role;
create trigger guard_existing_parent_registration_entry
before insert or update of applicant_user_id, parent_national_id, registration_type, status
on public.registration_applications
for each row execute function internal.guard_existing_parent_registration_entry();
