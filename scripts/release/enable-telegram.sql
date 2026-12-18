-- Production only. Install the queue and verify signed empty delivery first.
-- The old default stays recorded on existing rows. Never backfill opt-in.
do $check$
begin
 if to_regprocedure('public.shooter_delivery_v2(text,text,uuid)') is null
    or not exists (select from cron.job where jobname='telegram-registration-outbox-retry' and active)
    or to_regprocedure('internal.dispatch_shooter_telegram(text)') is null
    or to_regprocedure('internal.dispatch_future_telegram_v2(boolean)') is null
    or not exists (select from vault.decrypted_secrets where name='telegram_dispatch_project_ref'
                 and decrypted_secret='jgvfruijtixguavspyer')
    or not exists (select from vault.decrypted_secrets where name='telegram_dispatch_secret'
                 and length(decrypted_secret) between 1 and 512) then
   raise exception 'Unexpected environment or missing queue';
 end if;
end $check$;
alter table internal.telegram_login_outbox alter column delivery_opt_in set default true;
alter table internal.subscription_telegram_reminders alter column delivery_opt_in set default true;
select cron.schedule('shooter-future-telegram-v2','* * * * *',
 $$select internal.dispatch_future_telegram_v2();$$);
