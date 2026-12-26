import type { Subscription } from '../types.ts';
import { currentReminderMonth, reminderBillingMonth, subscriptionPeriodKey } from './subscription-reminders.ts';

type BillingRow = Pick<Subscription, 'id' | 'playerId' | 'status' | 'startDate' | 'endDate'>;

export function sumSubscriptionRefunds(rows: {subscription_id: string; amount: number | string}[]): Map<string, number> {
  const milli = new Map<string, number>();
  for (const row of rows) {
    const amount = Math.round(Number(row.amount) * 1000);
    if (row.subscription_id && Number.isSafeInteger(amount) && amount > 0) {
      milli.set(row.subscription_id, (milli.get(row.subscription_id) ?? 0) + amount);
    }
  }
  return new Map([...milli].map(([id, amount]) => [id, amount / 1000]));
}

export function subscriptionNetAmounts(original: number, refunded: number) {
  const base = Math.round(original * 1000);
  const refund = Math.round(refunded * 1000);
  if (!Number.isSafeInteger(base) || !Number.isSafeInteger(refund) || refund < 0 || refund > base) return null;
  return { original: base / 1000, refunded: refund / 1000, net: (base - refund) / 1000 };
}

export function needsSubscriptionReconciliation(sub: BillingRow, periods: ReadonlySet<string> | null): boolean {
  return sub.status === 'unpaid' && !!periods?.has(subscriptionPeriodKey(sub.id, sub.startDate, sub.endDate));
}

export function latestStartedCoverage(rows: BillingRow[], periods: ReadonlySet<string> | null, today: string): Map<string, BillingRow> {
  const latest = new Map<string, BillingRow>();
  for (const row of rows) {
    if ((row.status !== 'paid' && !needsSubscriptionReconciliation(row, periods)) || !row.startDate || row.startDate > today) continue;
    if ((latest.get(row.playerId)?.startDate ?? '') < row.startDate) latest.set(row.playerId, row);
  }
  return latest;
}

export function isSupersededPaidPeriod(row: BillingRow, latest: ReadonlyMap<string, BillingRow>): boolean {
  const current = latest.get(row.playerId);
  return row.status === 'paid' && !!current && row.startDate < current.startDate && row.endDate <= current.startDate;
}

export function advancePaymentNextDue(sub: BillingRow & Pick<Subscription, 'planType'>, periods: ReadonlySet<string> | null, today: string) {
  if (!periods?.has(subscriptionPeriodKey(sub.id, sub.startDate, sub.endDate)) || sub.startDate > today || sub.endDate < today
      || reminderBillingMonth(sub) === sub.startDate.slice(0, 7)) return null;
  return { date: sub.endDate, billingMonth: currentReminderMonth(sub.endDate) };
}
