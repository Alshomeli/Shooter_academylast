// Calendar-only dates are interpreted in Bahrain, never in the browser's local timezone.
const AR_DAYS = ['الأحد','الإثنين','الثلاثاء','الأربعاء','الخميس','الجمعة','السبت'];
const EN_DAYS = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
const normalize = (value: string) => value.normalize('NFKC').replace(/[أإآ]/g,'ا').replace(/[\u064B-\u065F\u0670\u0640]/g,'').trim().toLowerCase();
export function trainingCalendar(today: string, trainingDays: string[], recordedDates: string[], count = 14) {
  const start = new Date(today + 'T00:00:00Z');
  if (!Number.isFinite(start.getTime()) || start.toISOString().slice(0,10) !== today) return [];
  const configured = new Set(trainingDays.map(normalize));
  const recorded = new Map<string, number>();
  for (const date of recordedDates) recorded.set(date, (recorded.get(date) ?? 0) + 1);
  return Array.from({length: count}, (_, offset) => {
    const day = new Date(start.getTime() + offset * 86400000);
    const date = day.toISOString().slice(0,10);
    const weekday = day.getUTCDay();
    return {date, ar: AR_DAYS[weekday], en: EN_DAYS[weekday],
      scheduled: configured.has(normalize(AR_DAYS[weekday])) || configured.has(normalize(EN_DAYS[weekday])),
      recorded: recorded.get(date) ?? 0};
  });
}
export function bahrainCalendarToday(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', {timeZone:'Asia/Bahrain',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(now);
  const part = (type: string) => parts.find(p => p.type === type)?.value;
  return [part('year'),part('month'),part('day')].join('-');
}
