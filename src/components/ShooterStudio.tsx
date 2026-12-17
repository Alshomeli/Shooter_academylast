import { useId, useState } from 'react';
import { Eye, Monitor, Pencil, Smartphone } from 'lucide-react';
import type { Lang } from '@/types';
import type { ContentPayload } from '@/lib/site-content';

export type StudioSection = 'about' | 'programs' | 'gallery' | 'news' | 'contact';
type Props = {
  lang: Lang;
  busy: boolean;
  section: StudioSection | null;
  payload: ContentPayload;
  programs: { title: string; title_en?: string; body: string; body_en?: string }[];
  onChoose: (section: StudioSection) => void;
  onField: (key: string, value: string) => void;
  onSave: () => void;
};

const sections = [
  ['about', 'عن الأكاديمية', 'About the academy'],
  ['programs', 'البرامج التدريبية', 'Training programs'],
  ['guidance', 'التدريب والتوجيه', 'Training and guidance'],
  ['gallery', 'من قلب الملعب', 'From the field'],
  ['news', 'أخبار شوتر', 'Shooter news'],
  ['contact', 'نلتقي في الملعب', 'Meet on the field'],
] as const;

export function ShooterStudio({ lang, busy, section, payload, programs, onChoose, onField, onSave }: Props) {
  const ar = lang === 'ar';
  const [device, setDevice] = useState<'phone' | 'desktop'>('phone');
  const [previewLang, setPreviewLang] = useState<Lang>(lang);
  const arPreview = previewLang === 'ar';
  const heading = useId();
  const pick = (key: string, arFallback: string, enFallback: string) =>
    (arPreview ? payload[key] : payload[key + '_en'] || payload[key]) ?? (arPreview ? arFallback : enFallback);
  const styles = 'rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold dark:border-slate-600';
  const editable = section === 'about' || section === 'programs';
  const fields = section === 'about'
    ? [['about_title','عنوان القسم','Section title'],['about_body','الوصف الرئيسي','Main description'],['about_extra','الفقرة الإضافية','Additional paragraph']]
    : [['programs_title','عنوان البرامج','Programs title'],['programs_intro','وصف البرامج','Programs description']];
  return (
    <section aria-labelledby={heading} className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-900">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 id={heading} className="flex items-center gap-2 text-lg font-black"><Eye size={19} aria-hidden="true" />{ar ? 'استوديو شوتر' : 'Shooter Studio'}</h3>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">{ar ? 'اضغط على القسم لتعدّله. هذه معاينة للمسودة، وليست الموقع المنشور.' : 'Choose a section to edit. This is a draft preview, not the live website.'}</p>
        </div>
        <div className="flex flex-wrap gap-2" role="group" aria-label={ar ? 'إعدادات المعاينة' : 'Preview options'}>
          <button type="button" className={styles} aria-pressed={device === 'phone'} onClick={() => setDevice('phone')}><Smartphone size={16} className="inline" aria-hidden="true" /> {ar ? 'جوال' : 'Phone'}</button>
          <button type="button" className={styles} aria-pressed={device === 'desktop'} onClick={() => setDevice('desktop')}><Monitor size={16} className="inline" aria-hidden="true" /> {ar ? 'كمبيوتر' : 'Desktop'}</button>
          <button type="button" className={styles} onClick={() => setPreviewLang(arPreview ? 'en' : 'ar')}>{arPreview ? 'English' : 'العربية'}</button>
        </div>
      </div>
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,0.72fr)]">
        <div lang={previewLang} dir={arPreview ? 'rtl' : 'ltr'} className={`mx-auto w-full overflow-hidden rounded-2xl bg-slate-950 text-white ${device === 'phone' ? 'max-w-[400px]' : ''}`}>
          <div className="border-b border-white/20 bg-red-800 px-4 py-4 text-sm font-black tracking-wider">SHOOTER ACADEMY</div>
          <div className="space-y-2 p-3">
            {sections.map(([key, nameAr, nameEn], i) => {
              const name = arPreview ? nameAr : nameEn;
              const title = key === 'about' ? pick('about_title', 'كرة القدم أكثر من مجرد لعبة.', 'Football is more than just a game.')
                : key === 'programs' ? pick('programs_title', 'خطوة أقرب للتطور.', 'One Step Closer to Progress.') : name;
              const description = key === 'about' ? pick('about_body', 'تطوير المواهب الناشئة في المحرق.', 'Developing young football talent in Muharraq.')
                : key === 'programs' ? pick('programs_intro', 'تدريب متكامل، من الأساسيات إلى المنافسة.', 'Training from fundamentals to competition.') : '';
              if (key === 'guidance') return <div key={key} className="rounded-xl border border-white/15 p-3 text-sm text-slate-300">03 / {name} · {arPreview ? 'عرض فقط' : 'View only'}</div>;
              return <button type="button" className={`block w-full rounded-xl border p-3 text-start focus-visible:outline focus-visible:outline-2 focus-visible:outline-white ${section === key ? 'border-red-300 bg-red-950' : 'border-white/25 hover:border-white/70'}`}
                aria-pressed={section === key} key={key} disabled={busy} onClick={() => onChoose(key)}>
                <span className="flex items-center justify-between gap-2 text-xs font-semibold text-red-200"><span>{String(i + 1).padStart(2, '0')} / {name}</span><Pencil size={14} aria-hidden="true" /></span>
                {title && <span className="mt-1 block break-words font-black">{title}</span>}
                {description && <span className="mt-1 line-clamp-3 block break-words text-sm text-slate-200">{description}</span>}
                {key === 'programs' && programs.length > 0 && <span className={`mt-2 grid gap-1 ${device === 'desktop' ? 'sm:grid-cols-3' : ''}`}>
                  {programs.map((program, index) => <span className="block break-words rounded-md bg-white/10 px-2 py-1 text-xs" key={index}>{arPreview ? program.title : program.title_en || program.title}</span>)}
                </span>}
              </button>;
            })}
          </div>
        </div>
        {editable ? <div id="studio-inline-editor" className="min-w-0 scroll-mt-24 space-y-3" role="region" aria-label={ar ? 'محرّر النص' : 'Text editor'}>
          {fields.map(([key, labelAr, labelEn]) => <label key={key} className="block space-y-1 text-sm font-bold">
            <span>{ar ? labelAr : labelEn} · {arPreview ? 'العربية' : 'English'}</span>
            <textarea rows={key.endsWith('title') ? 1 : 3} disabled={busy} className="block w-full rounded-lg border border-slate-300 bg-white p-2 dark:border-slate-600 dark:bg-slate-950"
              lang={previewLang} dir={arPreview ? 'rtl' : 'ltr'} maxLength={1000} value={payload[arPreview ? key : key + '_en'] ?? ''}
              onChange={event => onField(arPreview ? key : key + '_en', event.target.value)} />
          </label>)}
          <button type="button" disabled={busy} onClick={onSave} className="rounded-lg bg-red-700 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">{ar ? 'حفظ المسودة' : 'Save draft'}</button>
          {section === 'programs' && <a href="#home-section-programs" className="ms-3 text-sm underline">{ar ? 'تعديل البطاقات والصور' : 'Edit cards and images'}</a>}
        </div> : <p className="text-sm text-slate-600 dark:text-slate-300">{ar ? 'اختر قسماً من المعاينة. الصور والأخبار وروابط التواصل تفتح محررها الحالي.' : 'Choose a section. Media, news and contact links open their existing editors.'}</p>}
      </div>
    </section>
  );
}
