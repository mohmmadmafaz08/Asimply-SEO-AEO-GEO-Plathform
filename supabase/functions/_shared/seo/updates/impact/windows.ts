// Assessment windows for one official update (impact-v1, pure). The baseline and the post-update window have the
// same length in whole weeks, so they contain the same weekdays and are compared as equal periods, never as unequal raw
// totals. The rollout itself is excluded from both and shown as daily averages only.
//
// * Completed update, at least 28 final days after the rollout end: final assessment, 28 days against the 28 before
//   the rollout start.
// * 14 to 27 days after the end: early assessment over the whole weeks available (14 or 21 days on each side).
// * Ongoing update, or fewer than 14 days after the end: pending. A preliminary comparison of the latest whole weeks
//   (at most 28) against as many days before the start is shown, without a classification.
// * Discover updates concern Google Discover, which web-search data does not measure: not applicable.
import { addDays } from '../../sync/plan.ts';

export const IMPACT_ENGINE_VERSION = 'impact-v1';
export const FULL_WINDOW_DAYS = 28;
export const MIN_POST_DAYS = 14;
/** Search Console keeps about 16 months of data; older updates are not assessed. */
export const MAX_UPDATE_AGE_DAYS = 480;

export type Window = { start: string; end: string };
export type UpdateRef = { id: string; kind: string; title: string; status: 'ongoing' | 'completed'; start_date: string; end_date: string | null;
  revision: number };

export type Plan =
  | { kind: 'not_applicable'; detail: string }
  | { kind: 'no_data'; detail: string }
  | { kind: 'pending'; detail: string; days: number | null; baseline: Window | null; post: Window | null; availableFrom: string | null }
  | { kind: 'assess'; stage: 'final' | 'early'; days: number; baseline: Window; post: Window };

export function daysBetween(start: string, end: string): number {
  return Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000);
}

function wholeWeeks(days: number, cap: number): number {
  return Math.min(cap, Math.floor(days / 7) * 7);
}

export function planWindows(update: UpdateRef, dataThrough: string | null): Plan {
  if (update.kind === 'discover_update') {
    return { kind: 'not_applicable', detail: 'This update concerns Google Discover. Search Console web-search data does not measure Discover, so its impact is not assessed here.' };
  }
  if (!dataThrough) return { kind: 'no_data', detail: 'No final Search Console data is available for this project.' };
  if (dataThrough < update.start_date) {
    return { kind: 'no_data', detail: `The project's final Search Console data ends on ${dataThrough}, before this update started.` };
  }
  const ended = update.status === 'completed' && update.end_date !== null;
  const after = ended ? daysBetween(update.end_date!, dataThrough) : 0;
  if (ended && after >= MIN_POST_DAYS) {
    const days = wholeWeeks(after, FULL_WINDOW_DAYS);
    return { kind: 'assess', stage: days === FULL_WINDOW_DAYS ? 'final' : 'early', days,
      baseline: { start: addDays(update.start_date, -days), end: addDays(update.start_date, -1) },
      post: { start: addDays(update.end_date!, 1), end: addDays(update.end_date!, days) } };
  }
  // Pending: the latest whole weeks since the start against as many days before it.
  const since = daysBetween(update.start_date, dataThrough) + 1;
  const days = wholeWeeks(since, FULL_WINDOW_DAYS);
  const availableFrom = ended ? addDays(update.end_date!, MIN_POST_DAYS) : null;
  const detail = ended
    ? `The rollout ended on ${update.end_date}. An assessment needs ${MIN_POST_DAYS} days of final data after the end (from ${availableFrom}).`
    : 'The rollout is still in progress according to Google. The impact is assessed after Google marks it complete and 14 days of final data follow.';
  if (days < 7) return { kind: 'pending', detail, days: null, baseline: null, post: null, availableFrom };
  return { kind: 'pending', detail, days, availableFrom,
    baseline: { start: addDays(update.start_date, -days), end: addDays(update.start_date, -1) },
    post: { start: addDays(dataThrough, -(days - 1)), end: dataThrough } };
}

/** Other updates whose period (an ongoing one until dataThrough) touches the assessed span, and where. */
export function overlapping(update: UpdateRef, all: UpdateRef[], span: { baseline: Window | null; post: Window | null }, dataThrough: string) {
  const out: { id: string; kind: string; title: string; start_date: string; end_date: string | null; during: ('baseline' | 'rollout' | 'post')[] }[] = [];
  const rollout = { start: update.start_date, end: update.end_date ?? dataThrough };
  for (const other of all) {
    if (other.id === update.id) continue;
    const period = { start: other.start_date, end: other.end_date ?? dataThrough };
    const touches = (window: Window | null) => window !== null && period.start <= window.end && period.end >= window.start;
    const during = ([['baseline', span.baseline], ['rollout', rollout], ['post', span.post]] as const)
      .filter(([, window]) => touches(window)).map(([name]) => name);
    if (during.length > 0) out.push({ id: other.id, kind: other.kind, title: other.title, start_date: other.start_date, end_date: other.end_date, during: [...during] });
  }
  return out;
}
