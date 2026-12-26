import type { Lang, Parent, Player, Subscription } from '../types.ts';
import { normalizeWhatsAppPhone } from './whatsapp-phone.ts';

const academyAdvanceDay = '26';

function followingMonth(month: string): string {
  const [year, numericMonth] = month.split('-').map(Number);
  return numericMonth === 12 ? `${year + 1}-01` : `${year}-${String(numericMonth + 1).padStart(2, '0')}`;
}

export function currentReminderMonth(today: string): string {
  const month = today.slice(0, 7);
  return today.slice(8, 10) >= academyAdvanceDay ? followingMonth(month) : month;
}

export function reminderBillingMonth(subscription: Pick<Subscription, 'startDate' | 'endDate' | 'planType'>): string {
  const startMonth = subscription.startDate.slice(0, 7);
  if (subscription.planType === 'monthly' && subscription.startDate === `${startMonth}-${academyAdvanceDay}`
      && subscription.endDate === `${followingMonth(startMonth)}-${academyAdvanceDay}`) {
    return followingMonth(startMonth);
  }
  return startMonth;
}

function formatBillingMonth(month: string, lang: Lang): string {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return month;
  return new Intl.DateTimeFormat(lang === 'ar' ? 'ar-BH' : 'en-GB',
    { month:'long', year:'numeric', calendar:'gregory', timeZone:'UTC' }).format(new Date(`${month}-01T00:00:00Z`));
}

export function subscriptionPeriodKey(id: string, start: string, end: string): string {
  return JSON.stringify([id, start, end]);
}

export function subscriptionRecipients(players: Player[], parents: Parent[], subscriptions: Subscription[], month: string, today: string, pending: ReadonlySet<string>, excludedPeriods: ReadonlySet<string> = new Set()) {
  const parentMap = new Map(parents.map(parent => [parent.id, parent]));
  const byPlayer = new Map(players.map(player => [player.id, player]));
  const groups = new Map<string, { player: Player; cents: number; expires: string[] }>();
  const processed = new Set<string>();
  if (!/^\d{4}-\d{2}$/.test(month)) return groups;
  for (const sub of subscriptions) {
    if (processed.has(sub.id) || sub.status !== 'unpaid' || pending.has(sub.id) ||
        excludedPeriods.has(subscriptionPeriodKey(sub.id, sub.startDate, sub.endDate)) ||
        !sub.startDate || reminderBillingMonth(sub) !== month || sub.startDate > today ||
        !Number.isFinite(sub.amount) || sub.amount <= 0) continue;
    const player = byPlayer.get(sub.playerId);
    const parent = player?.parentId ? parentMap.get(player.parentId) : undefined;
    if (!player || player.status !== 'active' || !parent?.name.trim() || parent.status !== 'active') continue;
    const phone = normalizeWhatsAppPhone(parent.whatsappPhone || parent.phone || '');
    if (!phone) continue;
    processed.add(sub.id);
    const group = groups.get(parent.id) ?? { player: {...player, parentName:parent.name, parentPhone:phone}, cents:0, expires:[] };
    group.cents += Math.round(sub.amount * 1000);
    if (sub.endDate && !group.expires.includes(sub.endDate)) group.expires.push(sub.endDate);
    groups.set(parent.id, group);
  }
  // Do not share financial details when one phone is assigned to different parent IDs.
  const phoneCounts = new Map<string, number>();
  for (const parent of parents) {
    const phone = normalizeWhatsAppPhone(parent.whatsappPhone || parent.phone || '');
    if (phone) phoneCounts.set(phone,(phoneCounts.get(phone) ?? 0) + 1);
  }
  for (const [id, group] of groups) if (phoneCounts.get(group.player.parentPhone) !== 1) groups.delete(id);
  return groups;
}

export function buildSubscriptionReminder(group: {player: Player; cents:number; expires:string[]}, month: string, iban: string, lang: Lang) {
  const total = (group.cents / 1000).toFixed(3);
  const billingMonthLabel = formatBillingMonth(month, lang);
  const dates = [...group.expires].sort().join(lang === 'ar' ? '، ' : ', ');
  const url = 'https://shooter.academy/?view=login';
  return lang === 'ar'
    ? `السلام عليكم ورحمة الله وبركاته،\n\nولي الأمر ${group.player.parentName} المحترم،\nتذكير بفاتورة اشتراك ${billingMonthLabel}: رسوم هذا الشهر مستحقة ولم تُسدّد بعد.\nالمبلغ المستحق: ${total} د.ب.${dates ? '\nتاريخ انتهاء الاشتراك: ' + dates : ''}\nالآيبان المعتمد للتحويل: ${iban}\n\nبعد التحويل، يرجى إرسال صورة أو لقطة شاشة لإيصال الدفع ردًا في هذه المحادثة، أو رفعها في حسابكم على المنصة لمراجعتها: ${url}\n\nشاكرين تعاونكم.\nأكاديمية شوتر لكرة القدم ❤️⚽`
    : `Dear ${group.player.parentName},\n\nYour ${billingMonthLabel} subscription invoice is due and unpaid.\nAmount due: BHD ${total}.${dates ? '\nSubscription expiry: ' + dates : ''}\nTransfer IBAN: ${iban}\n\nAfter transferring, reply with a screenshot of the payment receipt or upload it through your account for review: ${url}\n\nThank you.\nShooter Football Academy ❤️⚽`;
}
