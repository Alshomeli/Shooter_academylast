-- Keep the existing delivery, cadence, privileges and deduplication logic.
-- Change only candidate eligibility in the deployed daily reminder dispatcher.
do $patch$
declare
  before_sql text := pg_get_functiondef('internal.queue_daily_subscription_reminders()'::regprocedure);
  anchor text := $anchor$   and pa.user_id is not null and pa.status='active'
 loop$anchor$;
  replacement text := $replace$   and pa.user_id is not null and pa.status='active'
   and not exists (
     select 1 from public.subscription_reminder_period_exclusions x
     where x.subscription_id=s.id and x.period_start=s.start_date and x.period_end=s.end_date
   )
 loop$replace$;
begin
  if strpos(before_sql,'public.subscription_reminder_period_exclusions')>0 then return; end if;
  if length(before_sql)-length(replace(before_sql,anchor,''))<>length(anchor) then
    raise exception 'Unexpected daily reminder query; compare before applying';
  end if;
  execute replace(before_sql,anchor,replacement);
end $patch$;
