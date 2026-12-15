-- Install without scheduling or opting any row in. An empty signed call
-- checks the full dispatcher -> Edge -> claim path without messaging anyone.
create or replace function internal.dispatch_future_telegram_v2(p_empty_probe boolean default false)
returns bigint language plpgsql security definer set search_path='' as $$
declare
  dispatch_key text;
  request_id bigint;
  endpoint constant text := 'https://jgvfruijtixguavspyer.supabase.co/functions/v1/telegram-reply';
begin
  if strpos(pg_get_functiondef('internal.dispatch_telegram_registration_outbox()'::regprocedure),endpoint)=0 then
    raise exception 'Wrong dispatch environment';
  end if;
  if p_empty_probe then
    if exists(select from internal.telegram_login_outbox where delivery_opt_in)
       or exists(select from internal.subscription_telegram_reminders where delivery_opt_in)
    then raise exception 'Probe requires unactivated queues'; end if;
  elsif not exists(select from internal.telegram_login_outbox
                     where delivery_opt_in and status='pending' and attempts=0
                       and queued_at between now()-interval '30 minutes' and now())
    and not exists(select from internal.subscription_telegram_reminders
                    where delivery_opt_in and status='queued'
                      and reminder_day=(now() at time zone 'Asia/Bahrain')::date)
  then return null; end if;
  select decrypted_secret into dispatch_key from vault.decrypted_secrets
   where name='telegram_dispatch_secret' limit 1;
  if nullif(dispatch_key,'') is null then raise exception 'Missing dispatch configuration'; end if;
  select net.http_post(url:=endpoint,
     headers:=jsonb_build_object('Content-Type','application/json','X-Shooter-Dispatch-Secret',dispatch_key),
     body:=jsonb_build_object('action','flush_future_notifications'),timeout_milliseconds:=30000)
    into request_id;
  return request_id;
end $$;
revoke all on function internal.dispatch_future_telegram_v2(boolean) from public,anon,authenticated,service_role;
