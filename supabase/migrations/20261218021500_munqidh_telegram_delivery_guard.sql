-- MUN-005. Compatible with both the pre-alert database and the prior alert queue.
-- Never backfill or schedule a dispatch here. Existing rows stay excluded.
-- Supersede the old push routine even if its previous cron job still exists.
create or replace function internal.shooter_push_v1() returns void
language plpgsql security definer set search_path='' as $$
begin
  return;
end $$;
revoke all on function internal.shooter_push_v1() from public,anon,authenticated,service_role;
create table if not exists internal.shooter_alert_v1(
 kind text not null check(kind in ('reg','proof')), ref uuid not null,
 queued timestamptz not null default now(), due timestamptz default now(), first_sent timestamptz, reminded timestamptz,
 claim uuid, tries int not null default 0, primary key(kind,ref)
);
alter table internal.shooter_alert_v1 enable row level security;
revoke all on internal.shooter_alert_v1 from public,anon,authenticated;
create index if not exists shooter_alert_due on internal.shooter_alert_v1(due) where due is not null;

create table if not exists internal.shooter_evening_v1(
 report_day date primary key, claim uuid unique, due timestamptz, delivered timestamptz, attempts int not null default 1
);
alter table internal.shooter_evening_v1 enable row level security;
revoke all on internal.shooter_evening_v1 from public,anon,authenticated;
alter table internal.shooter_alert_v1
 add column if not exists delivery_opt_in boolean not null default false,
 add column if not exists review_reason text;
alter table internal.shooter_evening_v1
 add column if not exists review_reason text,
 add column if not exists delivery_opt_in boolean not null default false;
create or replace function internal.shooter_event_v1() returns trigger language plpgsql security definer set search_path='' as $event$
declare k text:=case when tg_table_name='registration_applications' then 'reg' else 'proof' end;
begin
 if tg_op='UPDATE' and new.status is not distinct from old.status then return new;end if;
 if new.status='pending' then
  insert into internal.shooter_alert_v1(kind,ref,delivery_opt_in) values(k,new.id,true)
  on conflict(kind,ref) do update set delivery_opt_in=true,review_reason=null,queued=now(),due=now(),first_sent=null,reminded=null,claim=null,tries=0;
 else
  update internal.shooter_alert_v1 set due=null,claim=null where kind=k and ref=new.id;
 end if;
 return new;
end $event$;
revoke all on function internal.shooter_event_v1() from public,anon,authenticated;
create or replace trigger shooter_alert_reg after insert or update of status on public.registration_applications for each row execute function internal.shooter_event_v1();
create or replace trigger shooter_alert_proof after insert or update of status on public.payment_proofs for each row execute function internal.shooter_event_v1();
create or replace function public.shooter_alerts_v1(p_op text,p_chat bigint default null,p_digest text default '',p_claim uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $alerts$
declare
 local_now timestamp:=now() at time zone 'Asia/Bahrain';
 evening boolean:=false;
 target text; lease uuid:=gen_random_uuid(); regs int; proofs int; nr int; np int; reminders int; oldest timestamptz;
 changed int; reports int;
begin
 if current_setting('role', true) is distinct from 'service_role' then raise insufficient_privilege; end if;
 if p_op='pending' then
  if p_chat is null or p_chat<=0 or not exists(select from internal.telegram_identity(p_chat) i where i.role='manager') then return jsonb_build_object('error','denied');end if;
 else
  if not exists(select from vault.decrypted_secrets where name='telegram_dispatch_secret' and length(decrypted_secret)>0 and encode(extensions.digest(decrypted_secret,'sha256'),'hex')=p_digest) then return jsonb_build_object('error','auth');end if;
  if p_op='auth' then return jsonb_build_object('ok',true);end if;
  -- A claim is never recycled after a timeout. Only a confirmed rate
  -- rejection may schedule another attempt. Finalization consumes the token.
  if p_op in ('ack','retry','review') and p_claim is not null then
   update internal.shooter_evening_v1 set claim=null,
    delivered=case when p_op='ack' then now() end,
    due=case when p_op='retry' and attempts<5 then now()+interval '4 minutes' end,
    review_reason=case when p_op='review' then 'unconfirmed'
                       when p_op='retry' and attempts>=5 then 'exhausted' end
    where delivery_opt_in and claim=p_claim and delivered is null;
   get diagnostics reports = row_count;
   if p_op='ack' then
    with finished as (
     update internal.shooter_alert_v1 set claim=null,tries=0,
      due=case when first_sent is null then now()+interval '2 hours' end,
      reminded=case when first_sent is not null then now() end,first_sent=coalesce(first_sent,now())
      where delivery_opt_in and claim=p_claim returning kind,ref,reminded
    ), synced as (
     update internal.telegram_registration_outbox o set sent_at=now(),status='sent',updated_at=now(),last_error=null
      from finished a where a.kind='reg' and a.reminded is null and o.application_id=a.ref and o.sent_at is null
    ) select count(*) into changed from finished;
   else
    update internal.shooter_alert_v1 set claim=null,
     due=case when p_op='retry' and tries<5 then now()+interval '4 minutes' end,
     review_reason=case when p_op='review' then 'unconfirmed' when tries>=5 then 'exhausted' end
     where delivery_opt_in and claim=p_claim;
    get diagnostics changed = row_count;
   end if;
   return jsonb_build_object('ok',changed+reports>0);
  end if;
  -- Fail closed if an older Edge version attempts the old claim protocol.
  if p_op is distinct from 'claim_v2' or p_claim is not null then return jsonb_build_object('error','unknown');end if;
  select min(b.telegram_chat_id)::text into target
   from internal.telegram_manager_bindings b join public.staff s on s.id=b.staff_id
   where b.active and s.status='active' and s.role='manager' and b.telegram_chat_id>0
   having count(distinct b.telegram_chat_id)=1;
  if target is null then return jsonb_build_object('skip',true);end if;
  if extract(hour from local_now)=21 then
   insert into internal.shooter_evening_v1 as d(report_day,claim,due,delivery_opt_in)
   values(local_now::date,lease,null,true)
   on conflict(report_day) do update set claim=excluded.claim,due=excluded.due,attempts=d.attempts+1
   where d.delivery_opt_in and d.claim is null and d.review_reason is null
    and d.delivered is null and d.due<=now() and d.attempts<5;
   evening:=found;
  end if;
  with eligible as (
   select a.kind,a.ref from internal.shooter_alert_v1 a where a.delivery_opt_in and a.claim is null
    and a.review_reason is null and a.due<=now() and a.tries<5
    and a.queued between now()-interval '24 hours' and now()
    and (a.first_sent is null or extract(hour from now() at time zone 'Asia/Bahrain') between 8 and 20)
    and ((a.kind='reg' and exists(select from public.registration_applications r where r.id=a.ref and r.status='pending'))
     or (a.kind='proof' and exists(select from public.payment_proofs p where p.id=a.ref and p.status='pending')))
    order by a.due for update skip locked limit 100
  ), claimed as (
   update internal.shooter_alert_v1 t set due=null,claim=lease,tries=tries+1
   from eligible e where t.kind=e.kind and t.ref=e.ref returning t.kind,t.first_sent
  ) select count(*) filter(where kind='reg' and first_sent is null),count(*) filter(where kind='proof' and first_sent is null),
    count(*) filter(where first_sent is not null) into nr,np,reminders from claimed;
  if not evening and nr+np+reminders=0 then return jsonb_build_object('skip',true);end if;
 end if;
 select count(*) filter(where k=1),count(*) filter(where k=2),min(dt) into regs,proofs,oldest from (
  select 1 k,submitted_at dt from public.registration_applications where status='pending'
  union all select 2,created_at from public.payment_proofs where status='pending'
 ) x;
 return jsonb_strip_nulls(jsonb_build_object('chat',target,'claim',case when p_op='claim_v2' then lease end,'reg',regs,'proof',proofs,
 'evening',case when evening then local_now::date end,'newreg',nr,'newproof',np,'reminders',reminders,'oldest',to_char(oldest at time zone 'Asia/Bahrain','DD/MM HH24:MI')));
end $alerts$;
revoke all on function public.shooter_alerts_v1(text,bigint,text,uuid) from public,anon,authenticated;
grant execute on function public.shooter_alerts_v1(text,bigint,text,uuid) to service_role;
-- Installation is inert until a separate, environment-specific activation.
-- remain ineligible even after a subsequent change to the column defaults.
alter table internal.telegram_login_outbox
 add column if not exists delivery_opt_in boolean not null default false,
 add column if not exists delivery_claim uuid;
alter table internal.subscription_telegram_reminders
 add column if not exists delivery_opt_in boolean not null default false,
 add column if not exists delivery_claim uuid;

-- Claim a single private chat per call. Combine the current notifications for
-- that chat. Neither names nor message contents leave the database.
create or replace function public.shooter_delivery_v2(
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
