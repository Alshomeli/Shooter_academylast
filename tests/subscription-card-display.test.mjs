import test from 'node:test';
import assert from 'node:assert/strict';
import { subscriptionPeriodKey } from '../src/lib/subscription-reminders.ts';
import { advancePaymentNextDue, latestStartedCoverage, isSupersededPaidPeriod, needsSubscriptionReconciliation, subscriptionNetAmounts, sumSubscriptionRefunds } from '../src/lib/subscription-card-display.ts';
const prior={id:'prev',playerId:'player',status:'paid',startDate:'2026-11-26',endDate:'2026-12-26'};
const next={id:'next',playerId:'player',status:'unpaid',startDate:'2026-12-26',endDate:'2027-01-26'};
const marked=new Set([subscriptionPeriodKey(next.id,next.startDate,next.endDate)]);
test('only actual refunds for that invoice contribute to net',()=>{
  const totals=sumSubscriptionRefunds([{subscription_id:'a',amount:10},{subscription_id:'a',amount:'5.000'},{subscription_id:'b',amount:15}]);
  assert.deepEqual(subscriptionNetAmounts(25,totals.get('a')),{original:25,refunded:15,net:10});
  assert.equal(subscriptionNetAmounts(10,15),null);
});
test('payment reconciliation excludes only the exact unpaid period',()=>{
  assert.equal(needsSubscriptionReconciliation(next,marked),true);
  assert.equal(needsSubscriptionReconciliation({...next,endDate:'2027-02-26'},marked),false);
  assert.equal(needsSubscriptionReconciliation({...next,status:'paid'},marked),false);
});
test('previous paid period is historical only after verified new coverage starts',()=>{
  assert.equal(isSupersededPaidPeriod(prior,latestStartedCoverage([prior,next],marked,'2026-12-26')),true);
  assert.equal(isSupersededPaidPeriod(prior,latestStartedCoverage([prior,next],marked,'2026-12-25')),false);
  assert.equal(isSupersededPaidPeriod(prior,latestStartedCoverage([prior,next],null,'2026-12-26')),false);
  assert.equal(isSupersededPaidPeriod(prior,latestStartedCoverage([prior,{...next,status:'paid'}],null,'2026-12-26')),true);
});

test('paid history stays in history when the newer period itself ends',()=>{
  assert.equal(isSupersededPaidPeriod(prior,latestStartedCoverage([prior,next],marked,'2027-01-27')),true);
  assert.equal(isSupersededPaidPeriod({...prior,status:'unpaid'},latestStartedCoverage([prior,next],marked,'2027-01-27')),false);
});

test('an advance-payment card shows the agreed boundary date and next billing month, not a new invoice',()=>{
  assert.deepEqual(advancePaymentNextDue({...next,planType:'monthly'},marked,'2026-12-26'), {date:'2027-01-26',billingMonth:'2027-02'});
  assert.equal(advancePaymentNextDue({...next,planType:'monthly'},null,'2026-12-26'),null);
  assert.equal(advancePaymentNextDue({...next,planType:'monthly'},marked,'2027-01-27'),null);
});
