-- Both role groups have identical ownership and validity requirements.
drop policy if exists telegram_operational_roles_own_code on public.telegram_link_codes;
alter policy telegram_link_codes_insert_own_staff_role on public.telegram_link_codes
  to authenticated
  with check (
    user_id = (select auth.uid())
    and role = (select public.my_telegram_staff_role())
    and role in ('manager', 'coach', 'parent', 'accountant', 'receptionist')
    and consumed_at is null
    and expires_at > now()
    and expires_at <= now() + interval '11 minutes'
  );
