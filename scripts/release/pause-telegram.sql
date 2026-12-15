-- Pause only the new channel. Leave all prior opt-in flags and receipts intact.
select cron.unschedule(jobid) from cron.job where jobname='shooter-future-telegram-v2';
alter table internal.telegram_login_outbox alter column delivery_opt_in set default false;
alter table internal.subscription_telegram_reminders alter column delivery_opt_in set default false;
