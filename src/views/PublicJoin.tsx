import { PublicAcademyShop } from '@/components/AcademyShop';
import { useState } from 'react';
import { ArrowUpLeft, CalendarDays, MapPin, Users } from 'lucide-react';
import { academyContact } from '@/data/public-academy';
import { prefs } from '@/lib/preferences';
import type { Lang } from '@/types';

const ageGroups = [
  { id: '2020-2021', ar: 'مواليد ٢٠٢٠–٢٠٢١', en: 'Born 2020–2021' },
  { id: '2018-2019', ar: 'مواليد ٢٠١٨–٢٠١٩', en: 'Born 2018–2019' },
  { id: '2016-2017', ar: 'مواليد ٢٠١٦–٢٠١٧', en: 'Born 2016–2017' },
  { id: '2014-2015', ar: 'مواليد ٢٠١٤–٢٠١٥', en: 'Born 2014–2015' },
  { id: 'other', ar: 'سنة ميلاد أخرى', en: 'Other birth year' },
];

export default function PublicJoin({ lang }: { lang: Lang }) {
  const [players, setPlayers] = useState(1);
  const [ageGroup, setAgeGroup] = useState('');
  const selectedGroup = ageGroups.find(group => group.id === ageGroup);
  const ar = lang === 'ar';
  const t = (arabic: string, english: string) => ar ? arabic : english;
  const money = (value: number) => new Intl.NumberFormat(ar ? 'ar-BH' : 'en-BH', {
    style: 'currency', currency: 'BHD', minimumFractionDigits: 0, maximumFractionDigits: 3,
  }).format(value);
  const card = 'rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6';
  const page = ar ? '/' : '/?lang=en';
  const goToAccount = () => prefs.saveLang(lang);

  return (
    <main dir={ar ? 'rtl' : 'ltr'} lang={lang} className="min-h-screen bg-slate-100 dark:bg-slate-950 px-4 pb-12 pt-5 text-slate-950 dark:text-slate-100">
      <div className="mx-auto max-w-3xl space-y-4">
        <nav className="flex flex-wrap items-center justify-between gap-4">
          <a href={page} className="flex min-h-11 items-center gap-2 font-bold">
            <img src="/shooter-header-logo.webp" className="object-contain" width="36" height="40" alt="" />
            {t('أكاديمية شوتر', 'Shooter Academy')}
          </a>
          <a href={ar ? '/?view=join&lang=en' : '/?view=join&lang=ar'} lang={ar ? 'en' : 'ar'} className="rounded-full border border-slate-300 px-4 py-2 text-sm font-bold">{ar ? 'English' : 'العربية'}</a>
        </nav>

        <header className="rounded-3xl bg-slate-950 px-6 py-8 text-white sm:px-9">
          <h1 className="text-3xl font-black sm:text-4xl">{t('طلب الانضمام لأكاديمية شوتر', 'Join Shooter Academy')}</h1>
          <p className="mt-3 text-slate-200">{t('اطّلع على التدريب والرسوم، ثم تابع تسجيل اللاعب من حساب ولي الأمر.', 'Review training and fees, then continue your player application from a parent account.')}</p>
        </header>

        <div className="grid gap-4 sm:grid-cols-2">
          <section className={card}>
            <MapPin aria-hidden="true" className="mb-3 text-brand-700" />
            <h2 className="text-lg font-bold">{t('موقع التدريب', 'Training location')}</h2>
            <p className="mt-2 text-slate-700 dark:text-slate-200">{t('شارع ٢٨، حالة النعيم، البحرين', 'Road 28, Halat Al Nuaim, Bahrain')}</p>
            <a href={academyContact.maps} target="_blank" rel="noopener noreferrer" className="mt-2 inline-flex min-h-11 items-center font-bold text-brand-700 underline">{t('فتح الخريطة', 'Open map')}</a>
          </section>
          <section className={card}>
            <CalendarDays aria-hidden="true" className="mb-3 text-brand-700" />
            <h2 className="text-lg font-bold">{t('الفئات ومواعيد التدريب', 'Age groups and training times')}</h2>
            <label htmlFor="join-age-group" className="mt-3 block text-sm font-bold">{t('اختر فئة مواليد اللاعب', 'Choose the player’s birth-year group')}</label>
            <select id="join-age-group" value={ageGroup} onChange={event => setAgeGroup(event.currentTarget.value)} className="mt-2 min-h-11 w-full rounded-lg border border-slate-400 bg-white px-3">
              <option value="">{t('اختر الفئة', 'Choose an age group')}</option>
              {ageGroups.map(group => <option key={group.id} value={group.id}>{t(group.ar, group.en)}</option>)}
            </select>
            <dl className="mt-4 space-y-2 rounded-xl bg-slate-100 dark:bg-slate-800 p-3 text-sm" aria-live="polite">
              {selectedGroup && <div><dt className="font-bold">{t('الفئة المختارة', 'Selected group')}</dt><dd>{t(selectedGroup.ar, selectedGroup.en)}</dd></div>}
              <div><dt className="font-bold">{t('أيام التدريب', 'Training days')}</dt><dd>{t('السبت، الاثنين، الأربعاء', 'Saturday, Monday, Wednesday')}</dd></div>
              <div><dt className="font-bold">{t('الفترة العامة للتدريب', 'General training window')}</dt><dd>{t('من ٤:٠٠ إلى ٨:٠٠ مساءً بتوقيت البحرين', '4:00–8:00 PM Bahrain time')}</dd></div>
              <div><dt className="font-bold">{t('مدة الحصة', 'Session length')}</dt><dd>{t('٦٠ دقيقة', '60 minutes')}</dd></div>
            </dl>
            <p className="mt-3 text-sm text-slate-700 dark:text-slate-200">{t('تؤكد الأكاديمية وقت حصة الفئة وتوافر المقاعد. يُحدَّد الفريق عند مراجعة الطلب حسب تاريخ الميلاد.', 'The academy confirms the group’s session time and availability. The team is assigned during application review based on date of birth.')}</p>
            <a href={academyContact.whatsapp} target="_blank" rel="noopener noreferrer" className="mt-2 inline-flex min-h-11 items-center font-bold text-brand-700 underline">{t('استفسر عن موعد الفئة عبر واتساب', 'Ask about group times on WhatsApp')}</a>
          </section>
        </div>

        <section className={card} aria-labelledby="join-fees">
          <div className="flex items-center gap-2">
            <Users aria-hidden="true" className="text-brand-700" />
            <h2 id="join-fees" className="text-lg font-bold">{t('رسوم الاشتراك الشهري', 'Monthly subscription')}</h2>
          </div>
          <p className="mt-2 text-lg font-bold tabular-nums text-slate-900 dark:text-slate-100">{money(25)} {t('لكل لاعب شهريًا', 'per player per month')}</p>
          <label htmlFor="join-player-count" className="mt-4 block text-sm font-bold">{t('عدد اللاعبين لحساب الرسوم', 'Number of players for estimate')}</label>
          <input id="join-player-count" type="number" min="1" step="1" inputMode="numeric" value={players || ''} onChange={event => {
            const count = event.currentTarget.valueAsNumber;
            setPlayers(Number.isSafeInteger(count) && count > 0 ? count : 0);
          }} className="mt-2 min-h-11 w-28 rounded-lg border border-slate-400 px-3" />
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-100 dark:bg-slate-800 p-4 text-slate-900 dark:text-slate-100 font-bold" aria-live="polite">
            <span>{t('الإجمالي المبدئي شهريًا', 'Estimated monthly total')}</span>
            <span className="text-xl font-black tabular-nums">{players ? money(players * 25) : '—'}</span>
          </div>
          <p className="mt-3 text-sm text-slate-700 dark:text-slate-200">{t('تؤكد الإدارة المبلغ بعد مراجعة الطلب، ثم يظهر خيار رفع إثبات الدفع في حساب ولي الأمر.', 'Management confirms the amount after reviewing the application. You can then upload payment proof from your parent account.')}</p>
        </section>

        <PublicAcademyShop lang={lang} />

        <div className="grid gap-3 sm:grid-cols-2">
          <a href="/?view=registration" onClick={goToAccount} className="flex min-h-12 items-center justify-center gap-2 rounded-xl bg-brand-700 px-4 py-3 text-center font-bold text-white hover:bg-brand-800">
            {t('متابعة تسجيل ولي أمر جديد', 'Continue as a new parent')} <ArrowUpLeft aria-hidden="true" size={18} />
          </a>
          <a href="/?view=login" onClick={goToAccount} className="flex min-h-12 items-center justify-center rounded-xl border border-slate-400 dark:border-slate-600 bg-white dark:bg-slate-900 px-4 py-3 text-center font-bold">
            {t('لدي حساب، تسجيل الدخول', 'Already have an account? Sign in')}
          </a>
        </div>
      </div>
    </main>
  );
}
