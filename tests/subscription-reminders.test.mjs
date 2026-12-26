import test from 'node:test';
import assert from 'node:assert/strict';
import { subscriptionRecipients, buildSubscriptionReminder, currentReminderMonth, reminderBillingMonth, subscriptionPeriodKey } from '../src/lib/subscription-reminders.ts';

const parent = {id:'p',name:'ولي أمر تجريبي',phone:'97339000000',whatsappPhone:'',status:'active'};
const player = id => ({id,parentId:'p',status:'active',name:'خاص',parentName:'اسم قديم',parentPhone:'00000000'});
const sub = (id,playerId,amount=25.375,status='unpaid',startDate='2026-12-01') => ({id,playerId,amount,status,startDate,endDate:'2026-12-31'});
const rows = [sub('a','one'),sub('b','two',20),sub('c','one',500,'paid'),sub('d','one',500,'exempt'),sub('e','one',500),sub('f','one',500,'unpaid','2026-12-29'),sub('g','one',500,'unpaid','2026-11-01')];
test('selected due month groups the verified parent and excludes paid, exempt, pending and future subscriptions', () => {
  const g = subscriptionRecipients([player('one'),player('two')],[parent],rows,'2026-12','2026-12-26',new Set(['e']));
  assert.equal(g.size,1);
  assert.equal(g.get('p').cents,45375);
  assert.equal(g.get('p').player.parentPhone,parent.phone);
  const message=buildSubscriptionReminder(g.get('p'),'2026-12','TEST-IBAN','ar');
  for(const x of [parent.name,'45.375','2026-12-31','TEST-IBAN','هذه المحادثة','https://shooter.academy/?view=login']) assert.ok(message.includes(x));
  assert.doesNotMatch(message,/خاص|اسم قديم|لتجنب إيقاف/);
});
test('ambiguous destination and missing parent are not used',()=> {
  for (const parents of [[],[parent,{...parent,id:'other'}]]) assert.equal(subscriptionRecipients([player('one')],parents,rows,'2026-12','2026-12-26',new Set()).size,0);
});

test('advance-payment reminder exclusion matches only the exact subscription period', () => {
  const jan = { ...sub('a','one',25,'unpaid','2026-12-26'), endDate:'2027-01-26' };
  const feb = { ...jan, startDate:'2027-01-26', endDate:'2027-02-26' };
  const other = { ...jan, id:'b', playerId:'two', amount:20 };
  const excluded = new Set([subscriptionPeriodKey(jan.id, jan.startDate, jan.endDate)]);
  assert.equal(subscriptionRecipients([player('one')],[parent],[jan],'2026-12','2026-12-26',new Set(),excluded).size,0);
  assert.equal(subscriptionRecipients([player('one'),player('two')],[parent],[jan,other],'2026-12','2026-12-26',new Set(),excluded).get('p').cents,20000);
  assert.equal(subscriptionRecipients([player('one')],[parent],[feb],'2027-01','2027-01-26',new Set(),excluded).get('p').cents,25000);
});

test('academy day-26 billing shows January on the December advance period and never sends early', () => {
  const january={...sub('a','one',25,'unpaid','2026-12-26'),planType:'monthly',endDate:'2027-01-26'};
  const february={...january,startDate:'2027-01-26',endDate:'2027-02-26'};
  assert.equal(currentReminderMonth('2026-12-25'),'2026-12');
  assert.equal(currentReminderMonth('2026-12-26'),'2027-01');
  assert.equal(reminderBillingMonth(january),'2027-01');
  assert.equal(reminderBillingMonth(february),'2027-02');
  assert.equal(subscriptionRecipients([player('one')],[parent],[january],'2027-01','2026-12-25',new Set()).size,0);
  assert.equal(subscriptionRecipients([player('one')],[parent],[january],'2026-12','2026-12-26',new Set()).size,0);
  const group=subscriptionRecipients([player('one')],[parent],[january],'2027-01','2026-12-26',new Set()).get('p');
  const message=buildSubscriptionReminder(group,'2027-01','TEST-IBAN','ar');
  assert.match(message,/فاتورة اشتراك يناير (٢٠٢٧|2027)/);
  assert.doesNotMatch(message,/ديسمبر/);
  assert.equal(subscriptionRecipients([player('one')],[parent],[january],'2027-01','2026-12-26',new Set(),new Set([subscriptionPeriodKey(january.id,january.startDate,january.endDate)])).size,0);
  assert.equal(subscriptionRecipients([player('one')],[parent],[february],'2027-02','2027-01-26',new Set(),new Set([subscriptionPeriodKey(january.id,january.startDate,january.endDate)])).get('p').cents,25000);
});
