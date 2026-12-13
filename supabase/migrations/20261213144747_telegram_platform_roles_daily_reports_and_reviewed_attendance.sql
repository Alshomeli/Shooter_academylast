-- Retain existing memberships and require a fresh link when roles change.
alter table public.telegram_link_codes drop constraint telegram_link_codes_role_check,
 add constraint telegram_link_codes_role_check check (role in ('manager','coach','accountant','receptionist','parent'));
alter table public.telegram_user_links drop constraint telegram_user_links_role_check,
 add constraint telegram_user_links_role_check check (role in ('manager','coach','accountant','receptionist','parent'));
create policy telegram_operational_roles_own_code on public.telegram_link_codes
 for insert to authenticated with check (
 user_id=(select auth.uid()) and role=(select public.my_telegram_staff_role())
 and role in ('accountant','receptionist') and consumed_at is null
 and expires_at>now() and expires_at<=now()+interval '11 minutes');
CREATE OR REPLACE FUNCTION internal.telegram_role_for_user(p_user_id uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 select role from (
 select s.role,0 priority from public.staff s where s.user_id=p_user_id and s.status='active' and s.role in ('manager','coach','accountant','receptionist')
 union all select 'parent',1 from public.parents p where p.user_id=p_user_id and p.status='active'
 ) r order by priority limit 1;
$function$;
CREATE OR REPLACE FUNCTION public.my_telegram_staff_role()
 RETURNS text
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select role from (
 select s.role,0 priority from public.staff s where s.user_id=auth.uid() and s.status='active' and s.role in ('manager','coach','accountant','receptionist')
 union all select 'parent',1 from public.parents p where p.user_id=auth.uid() and p.status='active'
 ) r order by priority limit 1;
$function$;
CREATE OR REPLACE FUNCTION internal.telegram_identity(p_chat_id bigint)
 RETURNS TABLE(user_id uuid, role text, staff_id text, parent_id text, display_name text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
 return query
 select l.user_id,l.role,s.id,null::text,s.name from public.telegram_user_links l
 join public.staff s on s.user_id=l.user_id and s.status='active' and s.role=l.role
 where l.chat_id=p_chat_id and l.is_active and l.role in ('manager','coach','accountant','receptionist')
 union all
 select l.user_id,l.role,null::text,p.id,p.name from public.telegram_user_links l
 join public.parents p on p.user_id=l.user_id and p.status='active'
 where l.chat_id=p_chat_id and l.is_active and l.role='parent' and not exists (select from public.staff st where st.user_id=l.user_id and st.status='active');
 update public.telegram_user_links set last_seen_at=now() where chat_id=p_chat_id and is_active;
end $function$;
CREATE OR REPLACE FUNCTION internal.consume_telegram_link_code(p_code text, p_chat_id bigint)
 RETURNS TABLE(user_id uuid, role text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_row public.telegram_link_codes%rowtype;
begin
  if p_chat_id is null or p_chat_id <= 0 or p_code is null or length(trim(p_code)) < 6 then return; end if;
  select * into v_row from public.telegram_link_codes
  where code_hash=encode(extensions.digest(upper(trim(p_code)),'sha256'),'hex')
    and consumed_at is null and expires_at>now()
  order by created_at desc limit 1 for update;
  if not found or v_row.role not in ('manager','coach','accountant','receptionist','parent') then return; end if;
  if internal.telegram_role_for_user(v_row.user_id) is distinct from v_row.role then return; end if;
  -- A newer code supersedes the previous one, even if the newer one was consumed.
  if exists (select 1 from public.telegram_link_codes as newer
             where newer.user_id=v_row.user_id and newer.created_at>v_row.created_at) then return; end if;
  -- Never transfer a private chat to another account or overwrite an active connection.
  if exists (select 1 from public.telegram_user_links as l
             where (l.chat_id=p_chat_id and l.user_id<>v_row.user_id)
                or (l.user_id=v_row.user_id and l.is_active)) then return; end if;
  insert into public.telegram_user_links(user_id,chat_id,role,telegram_user_code,linked_at,last_seen_at,is_active)
  values(v_row.user_id,p_chat_id,v_row.role,'TG-'||upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)),now(),now(),true)
  on conflict on constraint telegram_user_links_pkey do update set chat_id=excluded.chat_id,role=excluded.role,linked_at=now(),last_seen_at=now(),is_active=true
  where not telegram_user_links.is_active;
  if not found then return; end if;
  update public.telegram_link_codes set consumed_at=now() where id=v_row.id;
  return query select v_row.user_id,v_row.role;
end $function$;


create table internal.tg_rollcall_v1 (
  token uuid primary key default gen_random_uuid(),
  chat_id bigint not null, actor uuid not null, session_id text not null,
  baseline jsonb not null, changes jsonb not null default '{}',
  reviewed boolean not null default false,
  expires_at timestamptz not null default now()+interval '20 min'
);
alter table internal.tg_rollcall_v1 enable row level security;
revoke all on internal.tg_rollcall_v1 from public,anon,authenticated;
create index tg_rollcall_expiry_v1 on internal.tg_rollcall_v1(expires_at);
create function public.shooter_rollcall_v1(p_chat bigint,p_op text,p_ref text default '',p_index int default 0)
returns jsonb language plpgsql security definer set search_path='' as $roll$
declare
 actor_id uuid; staff_id_v text; role_v text;
 today_bh date:=(now() at time zone 'Asia/Bahrain')::date;
 d internal.tg_rollcall_v1%rowtype;
 sid text; team text; heading text; a jsonb; people jsonb; expected jsonb;
 item jsonb; selected text; key_v text; next_token uuid; n int:=0;
begin
 if p_chat is null or p_chat<=0 then return jsonb_build_object('error','denied'); end if;
 select i.user_id,i.staff_id,i.role into actor_id,staff_id_v,role_v
 from internal.telegram_identity(p_chat) i where i.role in ('manager','coach','receptionist');
 if actor_id is null or staff_id_v is null then return jsonb_build_object('error','denied'); end if;
 if p_op='schedule' then
  if role_v='receptionist' then return jsonb_build_object('error','denied'); end if;
  select coalesce(jsonb_agg(jsonb_build_object('name',t.name,'days',t.training_days,'time',t.training_time) order by t.name),'[]') into a
  from public.teams t where t.status='active' and (role_v in ('manager','receptionist') or internal.coach_has_team(staff_id_v,t.id));
  return jsonb_build_object('teams',a);
 end if;
 if p_op='sessions' then
  delete from internal.tg_rollcall_v1 where expires_at<=now();
  select coalesce(jsonb_agg(jsonb_build_object('ref',md5(s.id),'team',t.name,'title',s.title,'time',t.training_time,'status',s.status) order by t.name,s.id),'[]') into a
  from public.trainings s join public.teams t on t.id=s.team_id
  where s.session_date=today_bh and t.status='active' and (role_v in ('manager','receptionist') or internal.coach_has_team(staff_id_v,t.id));
  return jsonb_build_object('date',today_bh,'sessions',a);
 end if;
 if p_op='open' then
  select s.id into sid from public.trainings s where md5(s.id)=p_ref and s.session_date=today_bh;
 else
  select * into d from internal.tg_rollcall_v1 x
  where x.token::text=p_ref and x.actor=actor_id and x.chat_id=p_chat and x.expires_at>now() for update;
  if not found then return jsonb_build_object('error','expired'); end if;
  sid:=d.session_id;
  if p_op='cancel' then
   delete from internal.tg_rollcall_v1 where token=d.token;
   return jsonb_build_object('cancelled',true);
  end if;
 end if;
 select s.team_id, concat_ws(' · ',t.name,s.title) into team,heading
 from public.trainings s join public.teams t on t.id=s.team_id
 where s.id=sid and s.session_date=today_bh and s.status='scheduled' and t.status='active'
 and (role_v in ('manager','receptionist') or internal.coach_has_team(staff_id_v,t.id)) for share of s,t;
 if not found then return jsonb_build_object('error','unavailable'); end if;
 if p_op='save' then
  perform 1 from public.players p where p.id in (select jsonb_object_keys(d.changes)) order by p.id for share;
  if not d.reviewed or d.changes='{}'::jsonb then return jsonb_build_object('error','review'); end if;
  perform 1 from public.attendance x where x.training_id=sid order by x.player_id for update;
 end if;
 select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'num',p.jersey_number,'status',att.status,'version',att.row_version,'aid',att.id) order by p.name,p.id),'[]')
 into people from public.players p left join public.attendance att on att.training_id=sid and att.player_id=p.id
 where p.status='active' and p.archived_at is null and internal.player_in_training_category(p.id,team)
 and (role_v in ('manager','receptionist') or internal.coach_has_player(staff_id_v,p.id));
 select coalesce(jsonb_agg(v- 'name'- 'num' order by idx),'[]') into expected from jsonb_array_elements(people) with ordinality e(v,idx);
 if p_op='open' then
  if people='[]' then return jsonb_build_object('error','empty'); end if;
  insert into internal.tg_rollcall_v1(chat_id,actor,session_id,baseline) values(p_chat,actor_id,sid,expected) returning * into d;
 elsif d.baseline is distinct from expected then
  return jsonb_build_object('error','changed');
 elsif p_op in ('present','absent','excused','undo') then
  if p_index<0 or p_index>=jsonb_array_length(people) then return jsonb_build_object('error','expired'); end if;
  item:=people->p_index; key_v:=item->>'id';
  if role_v='receptionist' and item->>'aid' is not null then return jsonb_build_object('error','create_only'); end if;
  if p_op='undo' or p_op=item->>'status' then d.changes:=d.changes-key_v;
  else d.changes:=d.changes||jsonb_build_object(key_v,p_op); end if;
 elsif p_op='fill' then
  for item in select value from jsonb_array_elements(people) loop
   key_v:=item->>'id';
   if item->>'status' is null and not (d.changes ? key_v) then
    d.changes:=d.changes||jsonb_build_object(key_v,'present');
   end if;
  end loop;
 elsif p_op='save' then
  for item in select value from jsonb_array_elements(people) order by value->>'id' loop
   key_v:=item->>'id'; selected:=d.changes->>key_v;
   if selected is null then continue; end if;
   if item->>'aid' is null then
    insert into public.attendance(id,player_id,session_date,session_type,status,training_id,row_version)
    values('att-'||gen_random_uuid()::text,key_v,today_bh,'training',selected,sid,1);
   else
    if role_v='receptionist' then raise exception 'create_only'; end if;
    update public.attendance set status=selected where id=item->>'aid' and training_id=sid and player_id=key_v and row_version=(item->>'version')::bigint;
    if not found then raise exception 'attendance_changed'; end if;
   end if;
   n:=n+1;
  end loop;
  delete from internal.tg_rollcall_v1 where token=d.token;
  return jsonb_build_object('saved',n,'title',heading,'date',today_bh);
 elsif p_op not in ('page','review','pick') then return jsonb_build_object('error','expired');
 end if;
 update internal.tg_rollcall_v1 set token=gen_random_uuid(),changes=d.changes,reviewed=(p_op='review' and p_index+12>=(select count(*) from jsonb_object_keys(d.changes)))
 where token=d.token returning token into next_token;
 select jsonb_agg((v-'aid'-'id'-'version') || jsonb_build_object('change',d.changes->>(v->>'id')) order by idx) into a
 from jsonb_array_elements(people) with ordinality e(v,idx);
 return jsonb_build_object('token',next_token,'people',a,'title',heading,'date',today_bh);
exception when unique_violation then return jsonb_build_object('error','changed');
end $roll$;
revoke all on function public.shooter_rollcall_v1(bigint,text,text,integer) from public,anon,authenticated;
grant execute on function public.shooter_rollcall_v1(bigint,text,text,integer) to service_role;


create function public.shooter_digest_v1(p_chat bigint,p_topic text,p_page integer default 0)
returns jsonb language plpgsql security definer set search_path='' as $digest$
declare
 r text; sid text; pid text; dt date:=(now() at time zone 'Asia/Bahrain')::date;
 answer jsonb; totals jsonb; details jsonb; summary boolean:=p_topic='summary';
 first_row int; page_size constant int:=10;
begin
 if p_chat is null or p_chat<=0 or p_page is null or p_page not between 0 and 9999 then return jsonb_build_object('error','denied'); end if;
 select i.role,i.staff_id,i.parent_id into r,sid,pid from internal.telegram_identity(p_chat) i;
 if r is null or (r='parent' and pid is null) or (r<>'parent' and sid is null)
 or r not in ('manager','coach','parent','accountant','receptionist') then return jsonb_build_object('error','denied'); end if;
 first_row:=p_page*page_size;
 answer:=jsonb_build_object('day',dt,'role',r);
 if (summary or p_topic='stats') and r in ('manager','coach','receptionist','parent') then
  with records as (
   select a.status,p.name,t.name team,row_number() over(order by a.status,p.name,a.id) rn
   from public.attendance a join public.players p on p.id=a.player_id
   left join public.trainings tr on tr.id=a.training_id left join public.teams t on t.id=tr.team_id
   where a.session_date=dt and (r in ('manager','receptionist') or (r='coach' and internal.coach_has_player(sid,p.id)
    and (a.training_id is null or internal.coach_has_team(sid,tr.team_id))) or (r='parent' and p.parent_id=pid))
  ) select jsonb_build_object('n',count(*),'present',count(*) filter(where status='present'),'absent',count(*) filter(where status='absent'),'excused',count(*) filter(where status='excused')),
  jsonb_agg(jsonb_build_array(name,status,team) order by rn) filter(where not summary and rn>first_row and rn<=first_row+page_size) into totals,details from records;
  answer:=answer||jsonb_build_object('stats',totals);
 end if;
 if (summary or p_topic='trainings') and r in ('manager','coach','parent') then
  with records as (
   select tr.title,t.name,t.training_time,tr.status,row_number() over(order by t.training_time,t.name,tr.id) rn
   from public.trainings tr join public.teams t on t.id=tr.team_id
   where tr.session_date=dt and (r='manager' or (r='coach' and internal.coach_has_team(sid,t.id)) or
    (r='parent' and exists(select from public.players p where p.parent_id=pid and p.team_id=t.id and p.archived_at is null)))
  ) select jsonb_build_object('n',count(*),'scheduled',count(*) filter(where status='scheduled'),'completed',count(*) filter(where status='completed'),'cancelled',count(*) filter(where status='cancelled')),
  jsonb_agg(jsonb_build_array(name,title,training_time,status) order by rn) filter(where not summary and rn>first_row and rn<=first_row+page_size) into totals,details from records;
  answer:=answer||jsonb_build_object('trainings',totals);
 end if;
 if (summary or p_topic='subscriptions') and r in ('manager','accountant','parent') then
  with records as (
   select p.name,s.start_date,s.end_date,s.status,row_number() over(order by s.start_date desc,p.name,s.id) rn
   from public.subscriptions s join public.players p on p.id=s.player_id where (s.start_date=dt or s.end_date=dt)
   and s.status<>'cancelled' and (r in ('manager','accountant') or (r='parent' and p.parent_id=pid))
  ) select jsonb_build_object('n',count(*),'starts',count(*) filter(where start_date=dt),'ends',count(*) filter(where end_date=dt),'unpaid',count(*) filter(where status='unpaid')),
  jsonb_agg(jsonb_build_array(name,start_date=dt,end_date=dt,status) order by rn) filter(where not summary and rn>first_row and rn<=first_row+page_size) into totals,details from records;
  answer:=answer||jsonb_build_object('subscriptions',totals);
 end if;
 if (summary or p_topic='payments') and r in ('manager','accountant','parent') then
  with records as (
   select name,amount,row_number() over(order by sort_key desc,id) rn from (
    select p.name,x.amount,x.created_at as sort_key,x.id from public.transactions x left join public.players p on p.id=x.player_id
    where r in ('manager','accountant') and x.transaction_date=dt and x.type='revenue'
    union all
    select p.name,s.amount,s.paid_at,s.id from public.subscriptions s join public.players p on p.id=s.player_id
    where r='parent' and p.parent_id=pid and s.status='paid' and (s.paid_at at time zone 'Asia/Bahrain')::date=dt
   ) allowed
  ) select jsonb_build_object('n',count(*),'amount',coalesce(sum(amount),0)),
  jsonb_agg(jsonb_build_array(name,amount) order by rn) filter(where not summary and rn>first_row and rn<=first_row+page_size) into totals,details from records;
  answer:=answer||jsonb_build_object('payments',totals);
 end if;
 if (summary or p_topic in ('ratings','rated')) and r in ('manager','coach','parent') then
  with records as (
   select e.evaluation_date,p.name,e.overall_score,e.status,row_number() over(order by e.evaluation_date desc,e.created_at desc,e.id) rn
   from public.player_evaluations e join public.players p on p.id=e.player_id
   where (e.evaluation_date=dt or (p_topic='ratings' and e.evaluation_date<=dt)) and
    (r='manager' or (r='coach' and internal.coach_has_player(sid,p.id))
    or (r='parent' and p.parent_id=pid and e.status='published'))
  ) select jsonb_build_object('n',count(*),'published',count(*) filter(where status='published')),
  jsonb_agg(jsonb_build_array(name,evaluation_date,overall_score,status) order by rn) filter(where not summary and rn>first_row and rn<=first_row+page_size) into totals,details from records;
  answer:=answer||jsonb_build_object('ratings',totals);
 end if;
 if not summary and not (answer ? (case when p_topic='rated' then 'ratings' else p_topic end)) then return jsonb_build_object('error','denied'); end if;
 return answer||jsonb_build_object('rows',coalesce(details,'[]'::jsonb));
end $digest$;
revoke all on function public.shooter_digest_v1(bigint,text,integer) from public,anon,authenticated;
grant execute on function public.shooter_digest_v1(bigint,text,integer) to service_role;
