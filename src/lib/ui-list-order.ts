import type { Lang } from '../types';

const listNumbers = {
  ar: new Intl.NumberFormat('ar-BH', { useGrouping: false }),
  en: new Intl.NumberFormat('en', { useGrouping: false }),
};

export function formatListNumber(index: number, lang: Lang): string {
  return listNumbers[lang].format(index + 1);
}

export function newestFirst<T extends { timestamp: string }>(items: readonly T[]): T[] {
  const time = (value: string) => {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : Number.NEGATIVE_INFINITY;
  };
  return [...items].sort((a, b) => {
    const first = time(a.timestamp);
    const second = time(b.timestamp);
    return first === second ? 0 : first > second ? -1 : 1;
  });
}
