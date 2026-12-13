create table internal.shooter_alert_v1(
 kind text not null check(kind in ('reg','proof')), ref uuid not null,
 queued timestamptz not null default now(), due timestamptz default now(), first_sent timestamptz, reminded timestamptz,
 claim uuid, tries int not null default 0, primary key(kind,ref)
);
alter table internal.shooter_alert_v1 enable row level security;
revoke all on internal.shooter_alert_v1 from public,anon,authenticated;
create index shooter_alert_due on internal.shooter_alert_v1(due) where due is not null;

create function internal.shooter_push_v1() returns void language plpgsql security definer set search_path='' as $push$
declare k text;
begin
 if not exists(select from internal.shooter_alert_v1 where due<=now()) then return;end if;
 select decrypted_secret into k from vault.decrypted_secrets where name='telegram_dispatch_secret';
 if nullif(k,'') is null then return;end if;
 perform net.http_post(url:='https://jgvfruijtixguavspyer.supabase.co/functions/v1/telegram-reply',
 headers:=jsonb_build_object('Content-Type','application/json','X-Shooter-Dispatch-Secret',k),
 body:=jsonb_build_object('action','flush_registration_notifications'),timeout_milliseconds:=20000);
exception when others then raise warning 'telegram scheduled retry needed';
end $push$;
revoke all on function internal.shooter_push_v1() from public,anon,authenticated;

create function internal.shooter_event_v1() returns trigger language plpgsql security definer set search_path='' as $event$
declare k text:=case when tg_table_name='registration_applications' then 'reg' else 'proof' end;
begin
 if tg_op='UPDATE' and new.status is not distinct from old.status then return new;end if;
 if new.status='pending' then
  insert into internal.shooter_alert_v1(kind,ref) values(k,new.id)
  on conflict(kind,ref) do update set queued=now(),due=now(),first_sent=null,reminded=null,claim=null,tries=0;
  if k='proof' then perform internal.shooter_push_v1();end if;
 else
  update internal.shooter_alert_v1 set due=null,claim=null where kind=k and ref=new.id;
 end if;
 return new;
end $event$;
revoke all on function internal.shooter_event_v1() from public,anon,authenticated;
create trigger shooter_alert_reg after insert or update of status on public.registration_applications for each row execute function internal.shooter_event_v1();
create trigger shooter_alert_proof after insert or update of status on public.payment_proofs for each row execute function internal.shooter_event_v1();
insert into internal.shooter_alert_v1(kind,ref,queued)
 select 'reg',r.id,o.queued_at from public.registration_applications r join internal.telegram_registration_outbox o on o.application_id=r.id
 where r.status='pending' and o.sent_at is null
 union all select 'proof',p.id,p.created_at from public.payment_proofs p where p.status='pending'
 on conflict do nothing;

create function public.shooter_alerts_v1(p_op text,p_chat bigint default null,p_digest text default '',p_claim uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $alerts$
declare
 target text; lease uuid:=gen_random_uuid(); regs int; proofs int; nr int; np int; reminders int; oldest timestamptz;
begin
 if p_op='pending' then
  if p_chat is null or p_chat<=0 or not exists(select from internal.telegram_identity(p_chat) i where i.role='manager') then return jsonb_build_object('error','denied');end if;
 else
  if not exists(select from vault.decrypted_secrets where name='telegram_dispatch_secret' and length(decrypted_secret)>0 and encode(extensions.digest(decrypted_secret,'sha256'),'hex')=p_digest) then return jsonb_build_object('error','auth');end if;
  if p_op='auth' then return jsonb_build_object('ok',true);end if;
  if p_op in ('ack','retry') and p_claim is not null then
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
  if nr+np+reminders=0 then return jsonb_build_object('skip',true);end if;
 end if;
 select count(*) filter(where k=1),count(*) filter(where k=2),min(dt) into regs,proofs,oldest from (
  select 1 k,submitted_at dt from public.registration_applications where status='pending'
  union all select 2,created_at from public.payment_proofs where status='pending'
 ) x;
 return jsonb_strip_nulls(jsonb_build_object('chat',target,'claim',case when p_op='claim' then lease end,'reg',regs,'proof',proofs,
 'newreg',nr,'newproof',np,'reminders',reminders,'oldest',to_char(oldest at time zone 'Asia/Bahrain','DD/MM HH24:MI')));
end $alerts$;
revoke all on function public.shooter_alerts_v1(text,bigint,text,uuid) from public,anon,authenticated;
grant execute on function public.shooter_alerts_v1(text,bigint,text,uuid) to service_role;
select cron.schedule('shooter-pending-alerts-v1','*/5 * * * *','select internal.shooter_push_v1()');
create table internal.shooter_plan_v1(
 token uuid primary key default gen_random_uuid(),actor uuid not null,chat bigint not null,
 team text not null,kind text not null,day date not null,minutes int not null,title text not null,objective text not null,
 expires timestamptz not null default now()+interval '20 minutes'
);
alter table internal.shooter_plan_v1 enable row level security;
revoke all on internal.shooter_plan_v1 from public,anon,authenticated;
create index shooter_plan_expires on internal.shooter_plan_v1(expires);

create function public.shooter_plan_v1(p_chat bigint,p_op text,p_ref text default '',p_day date default null,p_minutes integer default null,p_title text default '',p_goal text default '')
returns jsonb language plpgsql security definer set search_path='' as $plan$
declare
 r text; sid text; uid uuid; tm public.teams; draft internal.shooter_plan_v1;
 today date:=(now() at time zone 'Asia/Bahrain')::date; result jsonb; recent jsonb; options jsonb; key_v text;
begin
 select i.role,i.staff_id,i.user_id into r,sid,uid from internal.telegram_identity(p_chat) i where i.role in ('manager','coach');
 if p_chat is null or p_chat<=0 or uid is null or sid is null then return jsonb_build_object('error','denied');end if;
 if p_op='list' then
  delete from internal.shooter_plan_v1 where expires<=now();
  select coalesce(jsonb_agg(jsonb_build_object('ref',left(md5(t.id),16),'name',t.name) order by t.name),'[]') into options
  from public.teams t where t.status='active' and (r='manager' or internal.coach_has_team(sid,t.id));
  return jsonb_build_object('teams',options);
 end if;
 if p_op in ('save','cancel') then
  select * into draft from internal.shooter_plan_v1 where token::text=p_ref and actor=uid and chat=p_chat and expires>now() for update;
  if not found then return jsonb_build_object('error','expired');end if;
  if p_op='cancel' then delete from internal.shooter_plan_v1 where token=draft.token;return jsonb_build_object('cancelled',true);end if;
  p_day:=draft.day;
 end if;
 select t.* into tm from public.teams t where t.status='active' and (r='manager' or internal.coach_has_team(sid,t.id))
 and (case when p_op='save' then t.id=draft.team and t.category_kind=draft.kind else left(md5(t.id),16)=p_ref end) for update;
 if not found then return jsonb_build_object('error','denied');end if;
 result:=jsonb_build_object('name',tm.name,'kind',tm.category_kind,'time',tm.training_time,'days',tm.training_days,'today',today);
 if p_op='dates' then return result;end if;
 if p_day is null or p_day<today or p_day>today+13 then return jsonb_build_object('error','date');end if;
 if exists(select from public.trainings t where t.team_id=tm.id and t.session_date=p_day and t.status<>'cancelled') then return jsonb_build_object('error','duplicate');end if;
 if p_op='save' then
  key_v:='tg-'||md5(tm.id||':'||p_day::text);
  if exists(select from public.trainings where id=key_v) then key_v:='tg-'||gen_random_uuid()::text;end if;
  insert into public.trainings(id,team_id,title,session_date,duration_minutes,objectives,status,row_version)
  values(key_v,tm.id,draft.title,draft.day,draft.minutes,draft.objective,'scheduled',1);
  delete from internal.shooter_plan_v1 where token=draft.token;
  return result||jsonb_build_object('saved',true,'title',draft.title,'day',draft.day,'minutes',draft.minutes);
 end if;
 select coalesce(jsonb_agg(t.title order by t.session_date desc),'[]') into recent from
  (select tr.title,tr.session_date from public.trainings tr where tr.team_id=tm.id and tr.session_date<p_day and tr.status<>'cancelled' order by tr.session_date desc limit 4)t;
 if p_op='options' then return result||jsonb_build_object('recent',recent);end if;
 if p_op is distinct from 'preview' or p_minutes is null or p_minutes not in (45,60,75,90) or coalesce(length(trim(p_title)),0) not between 2 and 90 or coalesce(length(p_goal),0) not between 3 and 350 then return jsonb_build_object('error','invalid');end if;
 insert into internal.shooter_plan_v1(actor,chat,team,kind,day,minutes,title,objective) values(uid,p_chat,tm.id,tm.category_kind,p_day,p_minutes,p_title,p_goal) returning * into draft;
 return result||jsonb_build_object('token',draft.token,'repeat',recent ? p_title);
exception when unique_violation then return jsonb_build_object('error','duplicate');
end $plan$;
revoke all on function public.shooter_plan_v1(bigint,text,text,date,integer,text,text) from public,anon,authenticated;
grant execute on function public.shooter_plan_v1(bigint,text,text,date,integer,text,text) to service_role;