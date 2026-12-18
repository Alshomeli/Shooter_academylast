CREATE OR REPLACE FUNCTION internal.issue_player_monthly_renewal(p_player_id text, p_start_date date, p_notify_parent boolean)
 RETURNS text
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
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
 if not exists(select 1 from public.players where id=p_player_id and status='active' and archived_at is null)
 then raise exception 'Active non-archived player required'; end if;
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
$function$
;
