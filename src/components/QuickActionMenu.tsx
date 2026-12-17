import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, type LucideIcon } from 'lucide-react';
import type { Lang } from '@/types';

interface QuickAction {
  id: string;
  label: string;
  icon: LucideIcon;
  run: () => void;
  disabled?: boolean;
}

export interface QuickActionGroup {
  id: string;
  label: string;
  icon: LucideIcon;
  actions: QuickAction[];
}

export function QuickActionMenu({ groups, lang }: { groups: QuickActionGroup[]; lang: Lang }) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const active = groups.find(group => group.id === selectedId);
  const heading = useRef<HTMLHeadingElement>(null);
  const moveFocus = useRef(false);
  const ar = lang === 'ar';
  const Back = ar ? ArrowRight : ArrowLeft;
  useEffect(() => {
    if (!moveFocus.current) return;
    moveFocus.current = false;
    heading.current?.focus();
  }, [selectedId]);

  const selectGroup = (id: string | null) => {
    moveFocus.current = true;
    setSelectedId(id);
  };
  const buttonClass = 'flex min-h-[52px] items-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-start text-sm font-bold hover:bg-brand-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600 disabled:opacity-50 dark:border-slate-700 dark:hover:bg-slate-800';

  return (
    <section aria-label={ar ? 'قائمة الإجراءات' : 'Actions menu'} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 ref={heading} tabIndex={-1} className="text-start text-base font-black">{active ? active.label : ar ? 'إجراءات سريعة' : 'Quick actions'}</h2>
          <p className="text-start text-xs text-slate-500 dark:text-slate-400">
            {active ? (ar ? 'اختر الإجراء' : 'Choose an action') : (ar ? 'اختر المجال أولًا' : 'Choose a category first')}
          </p>
        </div>
        {active && <button type="button" onClick={() => selectGroup(null)} className="flex min-h-[44px] items-center gap-1 rounded-lg border border-slate-200 px-3 text-sm font-bold focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-600 dark:border-slate-700">
          <Back aria-hidden="true" className="h-4 w-4"/>{ar ? 'رجوع' : 'Back'}
        </button>}
      </div>
      {!active ? (
        <label className="block space-y-1 text-start text-sm font-bold">
          <span>{ar ? 'المجال' : 'Category'}</span>
          <select value="" onChange={e => { if (e.target.value) selectGroup(e.target.value); }} className={`${buttonClass} w-full bg-white dark:bg-slate-900`}>
            <option value="">{ar ? 'اختر من القائمة…' : 'Choose from the list…'}</option>
            {groups.map(group => <option key={group.id} value={group.id}>{group.label}</option>)}
          </select>
        </label>
      ) : (
        <label className="block space-y-1 text-start text-sm font-bold">
          <span>{ar ? 'الإجراء' : 'Action'}</span>
          <select value="" onChange={e => {
            const action = active.actions.find(item => item.id === e.target.value && !item.disabled);
            action?.run();
          }} className={`${buttonClass} w-full bg-white dark:bg-slate-900`}>
            <option value="">{ar ? 'اختر الإجراء التالي…' : 'Choose the next action…'}</option>
            {active.actions.map(action => <option key={action.id} value={action.id} disabled={action.disabled}>{action.label}</option>)}
          </select>
        </label>
      )}
    </section>
  );
}
