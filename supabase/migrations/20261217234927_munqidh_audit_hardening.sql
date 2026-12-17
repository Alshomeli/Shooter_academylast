-- MUN-001: optimistic concurrency for PDF evaluations; deploy UI with this migration.
create or replace function internal.save_player_evaluation_v4(p_form jsonb, p_expected_version bigint)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_id uuid; v_version bigint;
begin
 if auth.uid() is null or not coalesce(internal.has_role(array['manager','coach']),false) then
   raise exception 'Not authorized' using errcode='42501';
 end if;
 if nullif(p_form->>'id','') is not null then
   select row_version into v_version from public.player_evaluations
    where id=(p_form->>'id')::uuid and (internal.has_role(array['manager']) or (coach_id=internal.current_staff_id() and internal.coach_has_player(internal.current_staff_id(),player_id))) for update;
   if not found or p_expected_version is null or v_version is distinct from p_expected_version then
     raise exception 'STALE_RECORD' using errcode='40001';
   end if;
 end if;
 v_id:=internal.save_player_evaluation_v3(p_form);
 select row_version into strict v_version from public.player_evaluations where id=v_id;
 return jsonb_build_object('id',v_id,'version',v_version);
end $$;
-- Preserve the existing hosted v4 signature (uuid result); add a version-returning adapter.
create or replace function public.save_player_evaluation_v4(p_form jsonb,p_expected_row_version bigint)
returns uuid language sql security invoker set search_path='' as $$
 select (internal.save_player_evaluation_v4($1,$2)->>'id')::uuid
$$;
create or replace function public.save_player_evaluation_v4_result(p_form jsonb,p_expected_row_version bigint)
returns jsonb language sql security invoker set search_path='' as $$
 select internal.save_player_evaluation_v4($1,$2)
$$;
revoke all on function internal.save_player_evaluation_v4(jsonb,bigint),public.save_player_evaluation_v4(jsonb,bigint),public.save_player_evaluation_v4_result(jsonb,bigint) from public,anon;
grant execute on function internal.save_player_evaluation_v4(jsonb,bigint),public.save_player_evaluation_v4(jsonb,bigint),public.save_player_evaluation_v4_result(jsonb,bigint) to authenticated;
-- No unversioned edits via the earlier API; the checked v4 function still uses v3 internally.
revoke all on function internal.save_player_evaluation_v3(jsonb),public.save_player_evaluation_v3(jsonb) from public,anon,authenticated;

-- MUN-002/003: restore ONLY checked public RPCs (same family grants as draft PR 198).
revoke all on function public.submit_family_payment_receipt(text[],text,date),public.resubmit_family_payment_receipt(uuid,text,date),public.review_family_payment_receipt(uuid,text,text),public.approve_family_payment_receipt(uuid,numeric),public.issue_player_monthly_renewal(text,date),public.issue_due_monthly_renewals(date) from public,anon;
grant execute on function public.submit_family_payment_receipt(text[],text,date),public.resubmit_family_payment_receipt(uuid,text,date),public.review_family_payment_receipt(uuid,text,text),public.approve_family_payment_receipt(uuid,numeric),public.issue_player_monthly_renewal(text,date),public.issue_due_monthly_renewals(date) to authenticated;

-- MUN-004: restore missing isolated scheduling implementation. Never activate it as part of a migration.
-- Add scheduled issuance without changing the manager authorization boundary.
create or replace function internal.issue_player_monthly_renewal(
 p_player_id text, p_start_date date, p_notify_parent boolean
) returns text language plpgsql security invoker set search_path = ''
as $$
declare
 v_fee numeric(9,3);
 v_end date;
 v_existing text;
 v_id text;
 v_parent_user_id uuid;
begin
 if p_player_id is null or p_start_date is null or p_start_date < (now() at time zone 'Asia/Bahrain')::date - 31 or p_start_date > (now() at time zone 'Asia/Bahrain')::date + 31 then raise exception 'Invalid renewal date'; end if;
 -- One player per transaction, serializes simultaneous duplicate requests.
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('renewal:'||p_player_id,0));
 if not exists(select 1 from public.players where id=p_player_id)
 then raise exception 'Player not found'; end if;
 -- Price is fixed when the renewal is created. Default 25 BHD.
 select coalesce((select monthly_amount from public.player_recurring_fees
   where player_id=p_player_id),25.000) into v_fee;
 if v_fee <= 0 then raise exception 'Zero-fee players require manager exemption flow'; end if;
 v_end := (p_start_date + interval '1 month')::date;
 -- Avoid existing date overlap, including a paid historical period.
 select id into v_existing from public.subscriptions
 where player_id=p_player_id and start_date=p_start_date and end_date=v_end
   and plan_type='monthly' limit 1;
 if v_existing is not null then return v_existing; end if;
 if exists(select 1 from public.subscriptions where player_id=p_player_id
   and start_date<=v_end and end_date>=p_start_date)
 then raise exception 'Renewal overlaps another subscription period' using errcode = '23P01'; end if;
 v_id:='sub-renew-'||pg_catalog.gen_random_uuid()::text;
 insert into public.subscriptions(id,player_id,plan_type,amount,start_date,end_date,status)
 values(v_id,p_player_id,'monthly',v_fee,p_start_date,v_end,'unpaid');
 select pa.user_id into v_parent_user_id from public.players pl
 join public.parents pa on pa.id=pl.parent_id where pl.id=p_player_id;
 if p_notify_parent and v_parent_user_id is not null then
   insert into public.notifications(id,title,message,timestamp,type,read,recipient_user_id)
   values('notif-renewal-'||v_id,'تجديد اشتراك مطلوب',
     'يرجى رفع إثبات تحويل تجديد الاشتراك بالمبلغ '||v_fee::text||' د.ب.',
     pg_catalog.to_char(now() at time zone 'Asia/Bahrain','YYYY-MM-DD HH24:MI'),
     'subscription',false,v_parent_user_id)
   on conflict(id) do nothing;
 end if;
 return v_id;
end
$$;
revoke all on function internal.issue_player_monthly_renewal(text,date,boolean) from public,anon,authenticated,service_role;

-- Preserve the manager API and keep the shared issuance code private.
create or replace function public.issue_player_monthly_renewal(p_player_id text, p_start_date date)
returns text language plpgsql security definer set search_path = '' as $$
begin
 if not exists (
  select 1 from public.staff where user_id=auth.uid() and status='active' and role='manager'
 ) then raise exception 'Manager authorization required'; end if;
 return internal.issue_player_monthly_renewal(p_player_id,p_start_date,true);
end
$$;

create or replace function internal.issue_scheduled_monthly_renewals()
returns integer language plpgsql security invoker set search_path = '' as $$
declare
 v_day date := (now() at time zone 'Asia/Bahrain')::date;
 v_player record;
 v_count integer := 0;
begin
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('scheduled-monthly-renewals',0));
 for v_player in
  select distinct on (s.player_id) s.player_id
  from public.subscriptions s
  join public.players p on p.id=s.player_id
  left join public.player_recurring_fees fee on fee.player_id=s.player_id
  where s.plan_type='monthly' and s.status='paid'
   and p.status='active' and p.archived_at is null
   and coalesce(fee.monthly_amount,25.000)>0
   and s.end_date < v_day and s.end_date >= v_day - 31
   and not exists (
    select 1 from public.subscriptions later
    where later.player_id=s.player_id and later.end_date>s.end_date
   )
  order by s.player_id,s.end_date desc
 loop
  begin
   -- The due-reminder task sends the parent's first notice.
   perform internal.issue_player_monthly_renewal(v_player.player_id,v_day,false);
   v_count:=v_count+1;
  exception when exclusion_violation or unique_violation then
   -- Concurrent manual issuance or an existing overlapping period.
   continue;
  end;
 end loop;
 return v_count;
end
$$;
revoke all on function internal.issue_scheduled_monthly_renewals() from public,anon,authenticated,service_role;


do $schedule$
begin
 if not exists(select 1 from cron.job where jobname='automatic-monthly-renewals') then
   perform cron.alter_job(cron.schedule('automatic-monthly-renewals','45 5 * * *','select internal.issue_scheduled_monthly_renewals();'),active:=false);
 end if;
end $schedule$;

-- MUN-005: no hardcoded production destination in a shared migration.
-- Retry stays disabled until the environment-specific Vault reference and test-only receiver are verified.
CREATE OR REPLACE FUNCTION internal.dispatch_telegram_registration_outbox()
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE v_secret text; v_request_id bigint; v_project_ref text;
BEGIN
  IF NOT EXISTS(SELECT 1 FROM internal.telegram_registration_outbox WHERE status IN ('pending','failed') AND attempts < 5)
     AND NOT EXISTS(SELECT 1 FROM internal.telegram_staff_application_outbox WHERE status IN ('pending','failed') AND attempts < 5)
     AND NOT EXISTS(SELECT 1 FROM internal.telegram_login_outbox WHERE status IN ('pending','failed') AND attempts < 5)
  AND NOT EXISTS(SELECT 1 FROM internal.subscription_telegram_reminders WHERE status='queued')
  THEN RETURN NULL; END IF;
  SELECT decrypted_secret INTO v_secret FROM vault.decrypted_secrets WHERE name = 'telegram_dispatch_secret' LIMIT 1;
  SELECT decrypted_secret INTO v_project_ref FROM vault.decrypted_secrets WHERE name='telegram_dispatch_project_ref' LIMIT 1;
  IF v_secret IS NULL OR v_project_ref IS NULL OR v_project_ref !~ '^[a-z0-9]{20}$' THEN RETURN NULL; END IF;
  SELECT net.http_post(
    url := 'https://' || v_project_ref || '.supabase.co/functions/v1/telegram-reply',
    headers := jsonb_build_object('Content-Type','application/json','X-Shooter-Dispatch-Secret', v_secret),
    body := jsonb_build_object('action','flush_registration_notifications'),
    timeout_milliseconds := 5000
  ) INTO v_request_id;
  RETURN v_request_id;
END;
$function$;
revoke all on function internal.dispatch_telegram_registration_outbox() from public,anon,authenticated,service_role;

-- MUN-006: check both the actual session assignment and player scope.
create or replace function internal.attendance_coach_session_allowed(p_player text,p_kind text,p_training text,p_match text)
returns boolean language sql stable security definer set search_path='' as $$
 select auth.uid() is not null and internal.coach_has_player(internal.current_staff_id(),p_player)
 and exists (
   select 1 from public.trainings tr join public.teams t on t.id=tr.team_id
   where p_kind='training' and p_match is null and tr.id=p_training and t.status='active'
     and internal.coach_has_team(internal.current_staff_id(),t.id)
   union all
   select 1 from public.matches m join public.teams t on t.id=m.team_id
   where p_kind='match' and p_training is null and m.id=p_match and t.status='active'
     and internal.coach_has_team(internal.current_staff_id(),t.id)
 )
$$;
revoke all on function internal.attendance_coach_session_allowed(text,text,text,text) from public,anon;
grant execute on function internal.attendance_coach_session_allowed(text,text,text,text) to authenticated;
create policy munqidh_attendance_coach_insert on public.attendance as restrictive for insert to authenticated
 with check (not internal.has_role(array['coach']) or internal.attendance_coach_session_allowed(player_id,session_type,training_id,match_id));
create policy munqidh_attendance_coach_update on public.attendance as restrictive for update to authenticated
 using (not internal.has_role(array['coach']) or internal.attendance_coach_session_allowed(player_id,session_type,training_id,match_id))
 with check (not internal.has_role(array['coach']) or internal.attendance_coach_session_allowed(player_id,session_type,training_id,match_id));

-- The SECURITY DEFINER RPC also requires the actual session, not just player scope.
CREATE OR REPLACE FUNCTION internal.record_attendance_entry_impl(
  p_player_id text, p_session_date date, p_session_type text DEFAULT 'training',
  p_status text DEFAULT 'present', p_notes text DEFAULT NULL,
  p_training_id text DEFAULT NULL, p_match_id text DEFAULT NULL
)
RETURNS public.attendance LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_role text;
  v_player public.players%rowtype;
  v_attendance public.attendance%rowtype;
  v_training_id text := nullif(trim(coalesce(p_training_id, '')), '');
  v_match_id text := nullif(trim(coalesce(p_match_id, '')), '');
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;
  v_role := internal.current_user_role();
  IF v_role IS NULL OR v_role NOT IN ('manager', 'coach') THEN
    RAISE EXCEPTION 'Only manager or coach can record attendance' USING ERRCODE = '42501';
  END IF;
  IF nullif(trim(coalesce(p_player_id, '')), '') IS NULL THEN RAISE EXCEPTION 'Player is required'; END IF;
  IF p_session_date IS NULL THEN RAISE EXCEPTION 'Session date is required'; END IF;
  IF p_session_type IS NULL OR p_session_type NOT IN ('training', 'match') THEN RAISE EXCEPTION 'Invalid session type'; END IF;
  IF p_status IS NULL OR p_status NOT IN ('present', 'absent', 'excused') THEN RAISE EXCEPTION 'Invalid attendance status'; END IF;
  IF (p_session_type = 'training' AND v_match_id IS NOT NULL)
     OR (p_session_type = 'match' AND v_training_id IS NOT NULL) THEN
    RAISE EXCEPTION 'Attendance session type must match its linked session';
  END IF;
  SELECT * INTO v_player FROM public.players WHERE id = p_player_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Player not found'; END IF;
  IF v_role = 'coach' AND NOT coalesce(internal.attendance_coach_session_allowed(v_player.id,p_session_type,v_training_id,v_match_id), false) THEN
    RAISE EXCEPTION 'Coach can only record attendance for own assigned session' USING ERRCODE = '42501';
  END IF;
  INSERT INTO public.attendance
    (id, player_id, session_date, session_type, status, notes, training_id, match_id)
  VALUES ('att-' || gen_random_uuid()::text, p_player_id, p_session_date, p_session_type,
    p_status, nullif(trim(coalesce(p_notes, '')), ''), v_training_id, v_match_id)
  ON CONFLICT (player_id, session_date, session_type, (coalesce(training_id, '')), (coalesce(match_id, '')))
  DO UPDATE SET status = excluded.status, notes = excluded.notes
  RETURNING * INTO v_attendance;
  RETURN v_attendance;
END;
$$;

-- MUN-007: website, gateway and Telegram resolve the same natural attendance key.
-- Preserve existing row identity (including notes), rather than conflicting on a Telegram-only id.
create or replace function public.telegram_set_training_attendance(
 p_chat_id bigint,p_training_id text,p_player_id text,p_status text
) returns boolean
language plpgsql security definer set search_path='' as $$
declare v_staff text; v_team text; v_today date := (now() at time zone 'Asia/Bahrain')::date;
begin
 if p_status is null or p_status not in ('present','absent','excused') then raise exception 'invalid_attendance_status'; end if;
 select i.staff_id into v_staff from internal.telegram_identity(p_chat_id) i where i.role='coach';
 if v_staff is null then raise exception 'coach_not_authorized'; end if;
 select t.team_id into v_team from public.trainings t where t.id=p_training_id and t.session_date=v_today;
 if v_team is null then raise exception 'training_not_today'; end if;
 if not exists(select 1 from public.teams tm where tm.id=v_team and tm.coach_id=v_staff) then raise exception 'not_coach_team'; end if;
 if not exists(select 1 from public.players p where p.id=p_player_id and p.team_id=v_team and p.status='active') then raise exception 'player_not_in_team'; end if;
 insert into public.attendance(id,player_id,session_date,session_type,status,training_id,row_version)
 values('att-tg-'||gen_random_uuid()::text,p_player_id,v_today,'training',p_status,p_training_id,1)
 on conflict (player_id,session_date,session_type,(coalesce(training_id,'')),(coalesce(match_id,''))) do update set status=excluded.status,row_version=public.attendance.row_version+1;
 return true;
end $$;
revoke all on function public.telegram_set_training_attendance(bigint,text,text,text) from public,anon,authenticated;
grant execute on function public.telegram_set_training_attendance(bigint,text,text,text) to service_role;

-- MUN-009: the business change and its execution record commit in one transaction.
-- A repeated confirmation of the same request returns its stored result, never re-executes.
-- A legacy executing row remains ambiguous; do not automatically replay it.
create or replace function internal.execute_ai_action_v2(p_request_id uuid,p_confirm boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a public.ai_action_requests%rowtype; p jsonb; v_role text; r jsonb; d jsonb;
begin
 if auth.uid() is null or p_confirm is distinct from true then raise exception 'Confirmation required' using errcode='42501'; end if;
 select role into v_role from public.staff where user_id=auth.uid() and status='active';
 if v_role is null then raise exception 'Active staff required' using errcode='42501'; end if;
 select * into a from public.ai_action_requests where id=p_request_id and user_id=auth.uid() for update;
 if not found then raise exception 'Action unavailable' using errcode='42501'; end if;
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
create or replace function public.execute_ai_action_v2(p_request_id uuid,p_confirm boolean)
returns jsonb language sql security invoker set search_path='' as $$
 select internal.execute_ai_action_v2($1,$2)
$$;
revoke all on function internal.execute_ai_action_v2(uuid,boolean),public.execute_ai_action_v2(uuid,boolean) from public,anon;
grant execute on function internal.execute_ai_action_v2(uuid,boolean),public.execute_ai_action_v2(uuid,boolean) to authenticated;
notify pgrst,'reload schema';
