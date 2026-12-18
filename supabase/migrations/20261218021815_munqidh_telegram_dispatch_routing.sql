-- MUN-005: route opted-in alert queues through the per-environment Vault configuration.
-- Installing these functions never enables cron, sends a request or changes opt-in flags.
create or replace function internal.dispatch_shooter_telegram(p_action text)
returns bigint language plpgsql security definer set search_path='' as $$
declare
 v_secret text; v_project_ref text; v_request_id bigint;
begin
 if p_action is null or p_action not in ('flush_registration_notifications','flush_future_notifications') then
   raise invalid_parameter_value;
 end if;
 select decrypted_secret into v_secret from vault.decrypted_secrets where name='telegram_dispatch_secret' limit 1;
 select decrypted_secret into v_project_ref from vault.decrypted_secrets where name='telegram_dispatch_project_ref' limit 1;
 if coalesce(length(v_secret),0) not between 1 and 512
    or v_project_ref is null or v_project_ref !~ '^[a-z0-9]{20}$' then return null; end if;
 select net.http_post(
   url:='https://'||v_project_ref||'.supabase.co/functions/v1/telegram-reply',
   headers:=jsonb_build_object('Content-Type','application/json','X-Shooter-Dispatch-Secret',v_secret),
   body:=jsonb_build_object('action',p_action),timeout_milliseconds:=30000
 ) into v_request_id;
 return v_request_id;
end $$;
revoke all on function internal.dispatch_shooter_telegram(text) from public,anon,authenticated,service_role;

create or replace function internal.dispatch_telegram_registration_outbox()
returns bigint language plpgsql security definer set search_path='' as $$
declare v_local timestamp:=now() at time zone 'Asia/Bahrain';
begin
 -- The claim RPC requires exactly one active private manager binding.
 if (select count(distinct b.telegram_chat_id) from internal.telegram_manager_bindings b
     join public.staff s on s.id=b.staff_id
     where b.active and s.status='active' and s.role='manager' and b.telegram_chat_id>0)<>1 then return null; end if;
 if not exists (
   select from internal.shooter_alert_v1 a
   where a.delivery_opt_in and a.claim is null and a.review_reason is null
   and a.due<=now() and a.tries<5 and a.queued between now()-interval '24 hours' and now()
   and (a.first_sent is null or extract(hour from v_local) between 8 and 20)
   and ((a.kind='reg' and exists(select from public.registration_applications r where r.id=a.ref and r.status='pending'))
     or (a.kind='proof' and exists(select from public.payment_proofs p where p.id=a.ref and p.status='pending')))
 ) and not (extract(hour from v_local)=21 and (
   not exists(select from internal.shooter_evening_v1 where report_day=v_local::date)
   or exists(select from internal.shooter_evening_v1 where report_day=v_local::date
      and delivery_opt_in and claim is null and delivered is null and review_reason is null
      and due<=now() and attempts<5)
 )) then return null; end if;
 return internal.dispatch_shooter_telegram('flush_registration_notifications');
end $$;
revoke all on function internal.dispatch_telegram_registration_outbox() from public,anon,authenticated,service_role;

create or replace function internal.dispatch_future_telegram_v2(p_empty_probe boolean default false)
returns bigint language plpgsql security definer set search_path='' as $$
begin
 if p_empty_probe then
   if exists(select from internal.telegram_login_outbox where delivery_opt_in)
      or exists(select from internal.subscription_telegram_reminders where delivery_opt_in) then
     raise exception 'Probe requires unactivated queues';
   end if;
 elsif not exists(select from internal.telegram_login_outbox where delivery_opt_in
       and status='pending' and attempts=0 and queued_at between now()-interval '30 minutes' and now())
   and not exists(select from internal.subscription_telegram_reminders where delivery_opt_in
       and status='queued' and reminder_day=(now() at time zone 'Asia/Bahrain')::date) then
   return null;
 end if;
 return internal.dispatch_shooter_telegram('flush_future_notifications');
end $$;
revoke all on function internal.dispatch_future_telegram_v2(boolean) from public,anon,authenticated,service_role;
