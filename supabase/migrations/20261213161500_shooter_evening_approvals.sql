create table internal.shooter_evening_v1(
 report_day date primary key, claim uuid unique, due timestamptz, delivered timestamptz, attempts int not null default 1
);
alter table internal.shooter_evening_v1 enable row level security;
revoke all on internal.shooter_evening_v1 from public,anon,authenticated;

create or replace function public.shooter_alerts_v1(p_op text,p_chat bigint default null,p_digest text default '',p_claim uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $alerts$
declare
 local_now timestamp:=now() at time zone 'Asia/Bahrain';
 evening boolean:=false;
 target text; lease uuid:=gen_random_uuid(); regs int; proofs int; nr int; np int; reminders int; oldest timestamptz;
begin
 if p_op='pending' then
  if p_chat is null or p_chat<=0 or not exists(select from internal.telegram_identity(p_chat) i where i.role='manager') then return jsonb_build_object('error','denied');end if;
 else
  if not exists(select from vault.decrypted_secrets where name='telegram_dispatch_secret' and length(decrypted_secret)>0 and encode(extensions.digest(decrypted_secret,'sha256'),'hex')=p_digest) then return jsonb_build_object('error','auth');end if;
  if p_op='auth' then return jsonb_build_object('ok',true);end if;
  if p_op in ('ack','retry') and p_claim is not null then
   update internal.shooter_evening_v1 set claim=null,
    delivered=case when p_op='ack' then now() end,
    due=case when p_op='retry' then now()+interval '4 minutes' end
    where claim=p_claim and delivered is null;
   if p_op='ack' then
    update internal.telegram_registration_outbox o set sent_at=now(),status='sent',updated_at=now(),last_error=null
    from internal.shooter_alert_v1 a where a.claim=p_claim and a.kind='reg' and a.first_sent is null and o.application_id=a.ref and o.sent_at is null;
    update internal.shooter_alert_v1 set claim=null,tries=0,
     due=case when first_sent is null then now()+interval '2 hours' end,
     reminded=case when first_sent is not null then now() end,first_sent=coalesce(first_sent,now()) where claim=p_claim;
   else
    update internal.shooter_alert_v1 set claim=null,due=now()+case when tries<4 then interval '4 min' else interval '30 min' end where claim=p_claim;
   end if;
   return jsonb_build_object('ok',true);
  end if;
  if p_op<>'claim' or p_op is null then return jsonb_build_object('error','unknown');end if;
  target:=haris.recipient();
  if target is null then return jsonb_build_object('skip',true);end if;
  if extract(hour from local_now)=21 then
   insert into internal.shooter_evening_v1 as d(report_day,claim,due)
   values(local_now::date,lease,now()+interval '3 minutes')
   on conflict(report_day) do update set claim=excluded.claim,due=excluded.due,attempts=d.attempts+1
   where d.delivered is null and d.due<=now() and d.attempts<6;
   evening:=found;
  end if;
  with eligible as (
   select a.kind,a.ref from internal.shooter_alert_v1 a where a.due<=now()
    and (a.first_sent is null or extract(hour from now() at time zone 'Asia/Bahrain') between 8 and 20)
    and ((a.kind='reg' and exists(select from public.registration_applications r where r.id=a.ref and r.status='pending'))
     or (a.kind='proof' and exists(select from public.payment_proofs p where p.id=a.ref and p.status='pending')))
    order by a.due for update skip locked limit 100
  ), claimed as (
   update internal.shooter_alert_v1 t set due=now()+interval '3 minutes',claim=lease,tries=tries+1
   from eligible e where t.kind=e.kind and t.ref=e.ref returning t.kind,t.first_sent
  ) select count(*) filter(where kind='reg' and first_sent is null),count(*) filter(where kind='proof' and first_sent is null),
    count(*) filter(where first_sent is not null) into nr,np,reminders from claimed;
  if not evening and nr+np+reminders=0 then return jsonb_build_object('skip',true);end if;
 end if;
 select count(*) filter(where k=1),count(*) filter(where k=2),min(dt) into regs,proofs,oldest from (
  select 1 k,submitted_at dt from public.registration_applications where status='pending'
  union all select 2,created_at from public.payment_proofs where status='pending'
 ) x;
 return jsonb_strip_nulls(jsonb_build_object('chat',target,'claim',case when p_op='claim' then lease end,'reg',regs,'proof',proofs,
 'evening',case when evening then local_now::date end,'newreg',nr,'newproof',np,'reminders',reminders,'oldest',to_char(oldest at time zone 'Asia/Bahrain','DD/MM HH24:MI')));
end $alerts$;
revoke all on function public.shooter_alerts_v1(text,bigint,text,uuid) from public,anon,authenticated;
grant execute on function public.shooter_alerts_v1(text,bigint,text,uuid) to service_role;
