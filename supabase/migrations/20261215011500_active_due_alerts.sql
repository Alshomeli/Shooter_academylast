create or replace function internal.management_alert_summary_impl()
returns jsonb
language plpgsql security definer set search_path=''
as $$
declare
  v_role text;
  v_today date := (now() at time zone 'Asia/Bahrain')::date;
  v_pending_proofs int := 0;
  v_expiring_staff_docs int := 0;
  v_expired_staff_docs int := 0;
  v_unpaid int := 0;
  v_due_amount numeric := 0;
begin
  select s.role into v_role from public.staff s
  where s.user_id=auth.uid() and s.status='active' limit 1;
  if v_role is null then raise exception 'active staff required'; end if;

  if v_role in ('manager','accountant') then
    select count(*) into v_pending_proofs from public.payment_proofs where status='pending';
    -- These are collection alerts. Accounting still counts all unpaid periods.
    select count(*), coalesce(sum(s.amount),0) into v_unpaid,v_due_amount
      from public.subscriptions s join public.players p on p.id=s.player_id
      where s.status='unpaid' and s.start_date<=v_today
        and p.status='active' and p.archived_at is null;
  end if;

  if v_role='manager' then
    select count(*) into v_expiring_staff_docs from public.staff_documents
      where document_type<>'profile_photo' and expiry_date between v_today and v_today+30;
    select count(*) into v_expired_staff_docs from public.staff_documents
      where document_type<>'profile_photo' and expiry_date < v_today;
  end if;

  return jsonb_build_object(
    'pendingPaymentProofs',v_pending_proofs,
    'expiringStaffDocuments',v_expiring_staff_docs,
    'expiredStaffDocuments',v_expired_staff_docs,
    'unpaidSubscriptions',v_unpaid,
    'dueAmount',v_due_amount,
    'asOf',v_today
  );
end $$;

-- Install only the eligibility predicate. Preserve each installation's existing
-- reminder cadence, deduplication, dispatch settings and function privileges.
do $patch$
declare
  current_def text := pg_get_functiondef('internal.queue_daily_subscription_reminders()'::regprocedure);
  expected text := 's.start_date<=v_day and pl.archived_at is null';
  replacement text := expected || ' and pl.status=''active''';
begin
  if strpos(current_def,replacement)>0 then return; end if;
  if array_length(string_to_array(current_def,expected),1) is distinct from 2 then
    raise exception 'Unexpected queue definition, review eligibility before migrating';
  end if;
  execute replace(current_def,expected,replacement);
end $patch$;
