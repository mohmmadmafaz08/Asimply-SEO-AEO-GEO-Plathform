// Date planning for Search Console synchronization (pure functions, unit-tested).
//
// * Dates are calendar days as Search Console reports them (America/Los_Angeles); "today" there is derived from UTC.
// * The first synchronization fetches INITIAL_DAYS days; later ones start the day after the last fetched final day,
//   so identical historical data is not downloaded again (Google: "avoid requerying the same data").
// * Only final data is stored. The final boundary comes from Google's first_incomplete_date when it reports one;
//   otherwise the latest day with data is trusted (or, with no data at all, today minus the documented 2-3 day delay).

export const INITIAL_DAYS = 90;
export const MAX_HISTORY_DAYS = 486; // Search Console keeps about 16 months
export const TYPICAL_DELAY_DAYS = 3;

const DAY_MS = 86_400_000;

export function toDate(value: number): string {
  return new Date(value).toISOString().slice(0, 10);
}

export function addDays(date: string, days: number): string {
  return toDate(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS);
}

export function daysBetween(start: string, end: string): number {
  return Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / DAY_MS);
}

export function eachDay(start: string, end: string): string[] {
  const days: string[] = [];
  for (let day = start; day <= end; day = addDays(day, 1)) days.push(day);
  return days;
}

/** The Pacific calendar date (UTC-8 is used year-round, so the result is never ahead of Google's day). */
export function pacificToday(nowMs: number): string {
  return toDate(nowMs - 8 * 3_600_000);
}

export type SyncWindow = { start: string; end: string } | null;

/** The days to request: null when everything up to yesterday (Pacific) was already fetched. */
export function syncWindow(nowMs: number, lastFetched: string | null): SyncWindow {
  const end = addDays(pacificToday(nowMs), -1);
  const earliest = addDays(end, -(MAX_HISTORY_DAYS - 1));
  const initialStart = addDays(end, -(INITIAL_DAYS - 1));
  const start = lastFetched ? addDays(lastFetched, 1) : initialStart;
  const bounded = start < earliest ? earliest : start;
  return bounded > end ? null : { start: bounded, end };
}

/** The last day whose data is final within [start, end], or null when no day of the window is final yet. */
export function finalThrough(window: { start: string; end: string }, firstIncompleteDate: string | null, datesWithRows: string[]): string | null {
  let last: string;
  if (firstIncompleteDate && /^\d{4}-\d{2}-\d{2}$/.test(firstIncompleteDate)) {
    last = addDays(firstIncompleteDate, -1);
  } else if (datesWithRows.length > 0) {
    last = datesWithRows.reduce((max, day) => (day > max ? day : max));
  } else {
    last = addDays(window.end, -TYPICAL_DELAY_DAYS);
  }
  if (last > window.end) last = window.end;
  return last < window.start ? null : last;
}
