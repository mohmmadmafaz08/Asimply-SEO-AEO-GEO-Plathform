import type { SeoRange } from '@/src/lib/api/seoApi';
import type { SearchType, SeoStatus } from '@/src/lib/api/seoSchemas';

// Reporting ranges end at the last day whose final Search Console data was collected (never "today": Search
// Console data arrives 2-3 days late and only final days are stored). The comparison range is the period of the
// same length immediately before it.

const DAY_MS = 86_400_000;

export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

export function lastFinalDate(status: SeoStatus | null | undefined, searchType: SearchType): string | null {
  return status?.data.find((item) => item.search_type === searchType)?.last_date ?? null;
}

export function reportingRange(end: string, days: number, compare: boolean): SeoRange {
  const start = addDays(end, -(days - 1));
  return { start, end, compareStart: compare ? addDays(start, -days) : null, compareEnd: compare ? addDays(start, -1) : null };
}

export function daysBetween(start: string, end: string): number {
  return Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / DAY_MS) + 1;
}

/**
 * A custom range, ending no later than the last collected final day, with the comparison period of the same length
 * immediately before it. Null when it starts after the last final day or is longer than maxDays.
 */
export function customRange(from: string, to: string, compare: boolean, lastFinal: string, maxDays: number): SeoRange | null {
  const end = to < lastFinal ? to : lastFinal;
  if (from > end) return null;
  const days = daysBetween(from, end);
  if (days > maxDays) return null;
  return { start: from, end, compareStart: compare ? addDays(from, -days) : null, compareEnd: compare ? addDays(from, -1) : null };
}

const FORMAT = new Intl.DateTimeFormat('en', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const SHORT = new Intl.DateTimeFormat('en', { day: 'numeric', month: 'short', timeZone: 'UTC' });

export const formatDay = (date: string) => FORMAT.format(new Date(`${date}T00:00:00Z`));
export const formatShortDay = (date: string) => SHORT.format(new Date(`${date}T00:00:00Z`));

export function formatRange(start: string, end: string): string {
  return start.slice(0, 4) === end.slice(0, 4) ? `${formatShortDay(start)} – ${formatDay(end)}` : `${formatDay(start)} – ${formatDay(end)}`;
}
