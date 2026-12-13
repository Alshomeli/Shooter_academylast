-- Read-only aggregation. Never accept a role, SQL, or player identifiers from chat.
create function public.shooter_manager_insight_v1(p_chat bigint,p_actor uuid,p_topic text,p_year int default null)
returns jsonb language plpgsql stable security definer set search_path='' as $body$
declare
 d date:=(now() at time zone 'Asia/Bahrain')::date;
 m date:=date_trunc('month',d)::date;
 result jsonb;
begin
 if p_chat is null or p_chat<=0 or not exists(
   select from internal.telegram_identity(p_chat) i where i.role='manager' and i.user_id=p_actor
 ) then return jsonb_build_object('error','denied'); end if;
 case p_topic
 when 'absence' then
  with ranked as (
   select id,team_id,row_number() over(partition by team_id order by session_date desc,created_at desc,id) rn
   from public.trainings where status='completed' and session_date<=d
  ), missed as (
   select p.id,p.name,t.name team from ranked r
   join public.teams t on t.id=r.team_id and t.status='active'
   join public.players p on p.team_id=t.id and p.status='active' and p.archived_at is null
   join public.attendance a on a.training_id=r.id and a.player_id=p.id
   where r.rn<=3 group by p.id,p.name,t.name
   having count(distinct r.id)=3 and bool_and(a.status is not distinct from 'absent')
  ) select jsonb_build_object('total',count(*),'rows',(
    select jsonb_agg(x) from (select name,team from missed order by team,name,id limit 50) x
  )) into result from missed;
 when 'arrears' then
  select jsonb_build_object('total',count(*),'amount',coalesce(sum(amount),0))
  into result from public.subscriptions where status='unpaid' and paid_at is null and end_date<d;
 when 'reviews' then
  with missing as (
   select s.id,s.name,t.id tid,t.name team,count(*) n
   from public.teams t join public.staff s on s.id=t.coach_id and s.status='active'
   join public.players p on p.team_id=t.id and p.status='active' and p.archived_at is null
   where t.status='active' and not exists(
    select from public.player_evaluations e where e.player_id=p.id and e.team_id=t.id and e.coach_id=s.id
     and e.status='published' and e.evaluation_date between m and d and e.published_at<=now()
   ) group by s.id,s.name,t.id,t.name
  ) select jsonb_build_object('total',count(*),'rows',(
   select jsonb_agg(x) from (select name,team,n from missing order by n desc,name,tid limit 50) x
  )) into result from missing;
 when 'plan' then
  if p_year is null or p_year not between 1990 and extract(year from d) then return jsonb_build_object('error','year'); end if;
  with latest as (
   select distinct on (p.id) e.* from public.players p
   join public.player_evaluations e on e.player_id=p.id and e.team_id=p.team_id
   where p.archived_at is null and p.status='active' and extract(year from p.birth_date)=p_year
   and e.status='published' and e.evaluation_date<=d and e.published_at<=now()
   order by p.id,e.evaluation_date desc,e.published_at desc,e.id
  ) select jsonb_build_object('total',count(*),'scores',jsonb_build_array(
    avg(technical_score),avg(tactical_score),avg(physical_score),avg(mental_score),avg(discipline_score)
  )) into result from latest;
 when 'month' then
  with sessions as (
   select id,status from public.trainings where session_date between m and d
  ) select jsonb_build_object('start',m,'end',d,
   'completed',(select count(*) from sessions where status='completed'),
   'cancelled',(select count(*) from sessions where status='cancelled'),
   'present',count(*) filter(where a.status='present'),
   'marked',count(*) filter(where a.status in ('present','absent')),
   'rated',(select count(distinct player_id) from public.player_evaluations
     where status='published' and evaluation_date between m and d and published_at<=now())
  ) into result from sessions s join public.attendance a on a.training_id=s.id where s.status='completed';
 else return jsonb_build_object('error','unknown');
 end case;
 return result;
end $body$;
revoke all on function public.shooter_manager_insight_v1(bigint,uuid,text,int) from public,anon,authenticated;
grant execute on function public.shooter_manager_insight_v1(bigint,uuid,text,int) to service_role;
