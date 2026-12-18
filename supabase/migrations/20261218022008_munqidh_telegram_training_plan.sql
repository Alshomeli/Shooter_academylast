-- Restore the missing service-only plan RPC without replaying legacy alert scheduling.
create table if not exists internal.shooter_plan_v1(
 token uuid primary key default gen_random_uuid(),actor uuid not null,chat bigint not null,
 team text not null,kind text not null,day date not null,minutes int not null,title text not null,objective text not null,
 expires timestamptz not null default now()+interval '20 minutes'
);
alter table internal.shooter_plan_v1 enable row level security;
revoke all on internal.shooter_plan_v1 from public,anon,authenticated;
create index if not exists shooter_plan_expires on internal.shooter_plan_v1(expires);

create or replace function public.shooter_plan_v1(p_chat bigint,p_op text,p_ref text default '',p_day date default null,p_minutes integer default null,p_title text default '',p_goal text default '')
returns jsonb language plpgsql security definer set search_path='' as $plan$
declare
 r text; sid text; uid uuid; tm public.teams; draft internal.shooter_plan_v1;
 today date:=(now() at time zone 'Asia/Bahrain')::date; result jsonb; recent jsonb; options jsonb; key_v text;
begin
 if current_setting('role',true) is distinct from 'service_role' then raise insufficient_privilege; end if;
 if p_chat is null or p_chat<=0 then return jsonb_build_object('error','denied'); end if;
 begin
   select i.role,i.staff_id,i.user_id into strict r,sid,uid
   from internal.telegram_identity(p_chat) i where i.role in ('manager','coach');
 exception when no_data_found or too_many_rows then return jsonb_build_object('error','denied'); end;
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
