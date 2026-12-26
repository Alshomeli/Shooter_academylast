-- Reminder-only exclusions: never change subscription balances, status, or receipts.
create table public.subscription_reminder_period_exclusions (
  subscription_id text not null references public.subscriptions(id) on delete cascade,
  period_start date not null,
  period_end date not null,
  created_at timestamptz not null default now(),
  primary key (subscription_id, period_start, period_end),
  check (period_start <= period_end)
);
alter table public.subscription_reminder_period_exclusions enable row level security;
revoke all on public.subscription_reminder_period_exclusions from public, anon, authenticated;
grant select on public.subscription_reminder_period_exclusions to authenticated;
create policy manager_read_subscription_reminder_period_exclusions
  on public.subscription_reminder_period_exclusions for select to authenticated
  using ((select internal.has_role(array['manager']::text[])));
