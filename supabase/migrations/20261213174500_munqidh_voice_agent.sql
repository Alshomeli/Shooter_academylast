create table internal.munqidh_sessions (
 chat bigint primary key, actor uuid not null, expires timestamptz not null,
 history jsonb not null default '[]', last_message bigint not null default 0,
 voice boolean not null default true, busy_until timestamptz, token uuid
);
alter table internal.munqidh_sessions enable row level security;
revoke all on internal.munqidh_sessions from public,anon,authenticated;
create function public.munqidh_v1(p_chat bigint,p_actor uuid,p_op text,p_message bigint,p_token uuid default null,p_turn jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $agent$
declare
 s internal.munqidh_sessions;
 d date:=(now() at time zone 'Asia/Bahrain')::date;
begin
 if p_chat is null or p_chat<=0 or p_message is null or p_message<=0 or not exists(
  select from internal.telegram_identity(p_chat) i where i.user_id=p_actor and i.role='manager'
 ) then return jsonb_build_object('error','denied');end if;
 if p_op='start' then
  insert into internal.munqidh_sessions(chat,actor,expires,last_message)
   values(p_chat,p_actor,now()+interval '20 minutes',p_message)
   on conflict(chat) do update set actor=p_actor,history='[]',last_message=p_message,
   expires=excluded.expires,token=null,busy_until=null,voice=true
   where internal.munqidh_sessions.last_message<p_message;
  return jsonb_build_object('active',found);
 end if;
 select * into s from internal.munqidh_sessions where chat=p_chat and actor=p_actor and expires>now() for update;
 if not found then return jsonb_build_object('active',false);end if;
 if p_op='save' then
  if p_token is null or s.token is distinct from p_token or s.last_message<>p_message or
    p_turn is null or jsonb_typeof(p_turn)<>'object' or length(p_turn::text)>9000 then
    return jsonb_build_object('error','expired');
  end if;
  update internal.munqidh_sessions set history=(case when jsonb_array_length(history)>=4 then history-0 else history end)||jsonb_build_array(p_turn),
    token=null,busy_until=null where chat=p_chat;
  return jsonb_build_object('active',true);
 end if;
 if p_message<=s.last_message then return jsonb_build_object('duplicate',true);end if;
 if p_op='stop' then
  delete from internal.munqidh_sessions where chat=p_chat;
  return jsonb_build_object('stopped',true);
 end if;
 if p_op in ('voice','text') then
  update internal.munqidh_sessions set voice=p_op='voice',last_message=p_message,token=null,busy_until=null where chat=p_chat;
  return jsonb_build_object('active',true);
 end if;
 if p_op<>'ask' or p_op is null then return jsonb_build_object('error','invalid');end if;
 if s.busy_until>now() then return jsonb_build_object('busy',true);end if;
 update internal.munqidh_sessions set token=gen_random_uuid(),last_message=p_message,
   busy_until=now()+interval '45 seconds', expires=now()+interval '20 minutes' where chat=p_chat returning * into s;
 return jsonb_build_object('active',true,'voice',s.voice,'token',s.token,'history',s.history,
  'facts',jsonb_build_object('bahrainDate',d,
    'activePlayers',(select count(*) from public.players where status='active' and archived_at is null),
    'activeTeams',(select count(*) from public.teams where status='active'),
    'pendingRegistrations',(select count(*) from public.registration_applications where status='pending'),
    'pendingPaymentProofs',(select count(*) from public.payment_proofs where status='pending'),
    'todayCompleted',(select count(*) from public.trainings where session_date=d and status='completed'),
    'todayScheduled',(select count(*) from public.trainings where session_date=d and status='scheduled'),
    'month',public.shooter_manager_insight_v1(p_chat,p_actor,'month'),
    'expiredUnpaidBHD',public.shooter_manager_insight_v1(p_chat,p_actor,'arrears'),
    'missingReviewsTeams',public.shooter_manager_insight_v1(p_chat,p_actor,'reviews')->'total',
    'playersAbsentLastThree',public.shooter_manager_insight_v1(p_chat,p_actor,'absence')->'total'
  ));
end $agent$;
revoke all on function public.munqidh_v1(bigint,uuid,text,bigint,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.munqidh_v1(bigint,uuid,text,bigint,uuid,jsonb) to service_role;
select cron.schedule('munqidh-session-cleanup','*/5 * * * *','delete from internal.munqidh_sessions where expires<=now()');
