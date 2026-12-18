// The manager dashboard can answer due-subscription questions through the
// existing financial scope. Do not change any coach or other page routing.
export function asksForDueSubscriptions(question: string): boolean {
  const text = question.normalize('NFKC').replace(/[\u064B-\u065F\u0670]/g, '');
  return /اشتراك|subscriptions?/i.test(text) &&
    /مستحق|مت[أا]خر|غير\s+(?:ال)?مدفوع|\b(?:unpaid|overdue|due)\b/i.test(text);
}
