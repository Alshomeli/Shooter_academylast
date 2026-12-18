-- MUN-009: prevent authorization from going stale while waiting on the action row.
create or replace function internal.execute_ai_action_v2(p_request_id uuid,p_confirm boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a public.ai_action_requests%rowtype; p jsonb; v_role text; r jsonb; d jsonb;
begin
 if auth.uid() is null or p_confirm is distinct from true then raise exception 'Confirmation required' using errcode='42501'; end if;
 select * into a from public.ai_action_requests where id=p_request_id and user_id=auth.uid() for update;
 if not found then raise exception 'Action unavailable' using errcode='42501'; end if;
 -- A waiting confirmation must authorize against the current staff role after
 -- acquiring the action lock. Hold a shared staff row lock until commit, so
 -- role or status revocation cannot race the authorized business mutation.
 select s.role into v_role from public.staff s where s.user_id=auth.uid() and s.status='active' for share of s;
 if v_role is null then raise exception 'Active staff required' using errcode='42501'; end if;
 if not (case a.operation
   when 'approve_registration' then v_role='manager'
   when 'review_registration' then v_role='manager'
   when 'record_subscription_payment' then v_role in ('manager','accountant')
   when 'record_attendance' then v_role in ('manager','coach')
   when 'publish_player_evaluation' then v_role in ('manager','coach')
   when 'create_subscription' then v_role in ('manager','accountant','receptionist')
   else false end) then raise exception 'Insufficient role' using errcode='42501'; end if;
 if a.status='executed' then
   return jsonb_build_object('requestId',a.id,'operation',a.operation,'status','executed','result',a.result);
 end if;
 if a.status<>'pending' then
   return jsonb_build_object('requestId',a.id,'status',a.status,'error',
     case when a.status='executing' then 'execution_outcome_uncertain' else 'action_not_pending' end);
 end if;
 if a.expires_at<=clock_timestamp() then
   update public.ai_action_requests set status='expired' where id=a.id;
   return jsonb_build_object('requestId',a.id,'status','expired','error','action_expired');
 end if;
 if exists(select 1 from public.ai_action_requests other where other.id<>a.id and other.user_id=a.user_id
   and other.operation=a.operation and other.payload=a.payload and other.status='executing') then
   return jsonb_build_object('requestId',a.id,'error','execution_outcome_uncertain');
 end if;
 p:=a.payload;
 case a.operation
 when 'approve_registration' then
   perform public.approve_registration_application((p->>'applicationId')::uuid);
   r:=jsonb_build_object('applicationId',p->>'applicationId','approved',true);
 when 'review_registration' then
   perform public.review_registration_application((p->>'applicationId')::uuid,p->>'status',nullif(p->>'notes',''));
   r:=jsonb_build_object('applicationId',p->>'applicationId','status',p->>'status');
 when 'record_subscription_payment' then
   d:=to_jsonb(public.record_subscription_payment(p->>'subscriptionId',(p->>'amount')::numeric,p->>'paymentMethod',p->>'transactionDate',nullif(p->>'description','')));
   r:=jsonb_build_object('subscriptionId',p->>'subscriptionId','amount',p->'amount','paymentMethod',p->>'paymentMethod','transactionId',d->>'id');
 when 'record_attendance' then
   d:=to_jsonb(public.record_attendance_entry(p->>'playerId',(p->>'sessionDate')::date,p->>'sessionType',p->>'status',nullif(p->>'notes',''),p->>'trainingId',p->>'matchId'));
   r:=jsonb_build_object('attendanceId',d->>'id','playerId',p->>'playerId','sessionDate',p->>'sessionDate','sessionType',p->>'sessionType','status',p->>'status');
 when 'publish_player_evaluation' then
   d:=to_jsonb(public.publish_player_evaluation((p->>'evaluationId')::uuid));
   r:=jsonb_build_object('evaluationId',p->>'evaluationId','playerId',d->>'player_id','status',d->>'status','publishedAt',d->>'published_at');
 when 'create_subscription' then
   d:=to_jsonb(public.create_subscription_entry(p->>'playerId',p->>'planType',(p->>'startDate')::date));
   r:=jsonb_build_object('subscriptionId',d->>'id','playerId',d->>'player_id','planType',d->>'plan_type','amount',d->'amount','startDate',d->>'start_date','endDate',d->>'end_date','status',d->>'status');
 end case;
 update public.ai_action_requests set status='executed',result=r,executed_at=clock_timestamp(),execution_started_at=null,error_code=null where id=a.id;
 return jsonb_build_object('requestId',a.id,'operation',a.operation,'status','executed','result',r);
end $$;
revoke all on function internal.execute_ai_action_v2(uuid,boolean) from public,anon;
grant execute on function internal.execute_ai_action_v2(uuid,boolean) to authenticated;
