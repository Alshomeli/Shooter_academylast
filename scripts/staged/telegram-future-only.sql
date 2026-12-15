-- Staging only. No scheduling or activation here. Rows created before opt-in
-- remain ineligible even after a subsequent change to the column defaults.
alter table internal.telegram_login_outbox
 add column delivery_opt_in boolean not null default false,
 add column delivery_claim uuid;
alter table internal.subscription_telegram_reminders
 add column delivery_opt_in boolean not null default false,
 add column delivery_claim uuid;

-- Claim a single private chat per call. Combine the current notifications for
-- that chat. Neither names nor message contents leave the database.
create function public.shooter_delivery_v2(
 p_digest text, p_op text, p_claim uuid default null
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 v_today date := (now() at time zone 'Asia/Bahrain')::date;
 target bigint;
 token uuid := gen_random_uuid();
 logins integer := 0;
 dues integer := 0;
begin
 if current_setting('role', true) is distinct from 'service_role'
    or (public.shooter_alerts_v1(p_op=>'auth',p_digest=>p_digest)->>'ok') is distinct from 'true'
 then raise insufficient_privilege; end if;

 if p_op in ('sent','failed') and p_claim is not null then
  update internal.telegram_login_outbox set status=p_op, updated_at=now(),
    sent_at=case when p_op='sent' then now() end,
    last_error=case when p_op='failed' then 'delivery_not_confirmed' end,
    delivery_claim=null
   where delivery_opt_in and delivery_claim=p_claim and status='processing';
  get diagnostics logins = row_count;
  update internal.subscription_telegram_reminders set status=p_op,delivery_claim=null
   where delivery_opt_in and delivery_claim=p_claim and status='attempted';
  get diagnostics dues = row_count;
  return jsonb_build_object('ok',logins+dues>0);
 end if;
 if p_op is distinct from 'claim' or p_claim is not null then raise invalid_parameter_value; end if;

 -- Do not route login events to an arbitrary chat if bindings are ambiguous.
 select min(b.telegram_chat_id) into target
 from internal.telegram_manager_bindings b join public.staff s on s.id=b.staff_id
 where b.active and s.status='active' and s.role='manager' and b.telegram_chat_id>0
 having count(distinct b.telegram_chat_id)=1;
 if target is not null then
  with candidates as (
   select o.id from internal.telegram_login_outbox o
   join public.login_audit_logs a on a.id=o.login_audit_id and a.action='login'
   where o.delivery_opt_in and o.status='pending' and o.attempts=0
     and o.queued_at between now()-interval '30 minutes' and now()
   order by o.queued_at limit 50 for update of o skip locked
  )
  update internal.telegram_login_outbox o set status='processing',attempts=1,
      updated_at=now(),delivery_claim=token from candidates c where c.id=o.id;
  get diagnostics logins = row_count;
 end if;
 if logins=0 then
  -- Validate the current account link, player, proof and subscription again
  -- at claim time, even if they were valid at the time the queue was filled.
  with eligible as materialized (
   select r.id,r.chat_id from internal.subscription_telegram_reminders r
    join public.subscriptions s on s.id=r.subscription_id
    join public.players pl on pl.id=s.player_id
    join public.parents pa on pa.id=pl.parent_id
   where r.delivery_opt_in and r.status='queued' and r.reminder_day=v_today
    and r.chat_id>0 and s.status='unpaid' and s.start_date<=v_today
    and pl.archived_at is null and pl.status='active' and pa.status='active'
    and not exists(select from public.payment_proofs pp where pp.subscription_id=s.id and pp.status='pending')
    and not exists(select from public.family_payment_receipt_items i
      join public.family_payment_receipts f on f.id=i.receipt_id
      where i.subscription_id=s.id and f.status='pending')
    and ((r.recipient_role='parent' and exists(
      select from public.telegram_user_links l where l.chat_id=r.chat_id
       and l.user_id=pa.user_id and l.is_active and l.role='parent'))
     or (r.recipient_role='manager' and exists(
      select from internal.telegram_manager_bindings b join public.staff st on st.id=b.staff_id
       where b.active and b.telegram_chat_id=r.chat_id and st.status='active' and st.role='manager')))
  ), candidates as (
   select o.id from internal.subscription_telegram_reminders o join eligible e using(id)
    where e.chat_id=(select min(chat_id) from eligible) and o.status='queued'
    order by o.id limit 50 for update of o skip locked
  ), claimed as (
   update internal.subscription_telegram_reminders r set status='attempted',attempted_at=now(),
    delivery_claim=token from candidates c where r.id=c.id returning r.chat_id
  ) select min(chat_id),count(*) into target,dues from claimed;
 end if;
 if logins+dues=0 then return jsonb_build_object('empty',true); end if;
 return jsonb_build_object('claim',token,'chat',target::text,'logins',logins,'dues',dues);
end $$;
revoke all on function public.shooter_delivery_v2(text,text,uuid) from public,anon,authenticated;
grant execute on function public.shooter_delivery_v2(text,text,uuid) to service_role;
