import type { Lang } from '@/types';
import { formatListNumber } from '@/lib/ui-list-order';

export function ListNumber({ index, lang }: { index: number; lang: Lang }) {
  return (
    <span className="inline-flex min-w-6 shrink-0 items-center justify-center rounded-md border border-slate-200 bg-slate-100 px-1 py-0.5 align-middle text-[11px] font-bold tabular-nums text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
      {formatListNumber(index, lang)}
    </span>
  );
}
