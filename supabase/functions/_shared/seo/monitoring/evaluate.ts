// One evaluation of the monitoring rules over the inputs of a project (pure apart from hashing).
// Subjects: the site (property totals), monitored keywords and pages, and the top pages and queries. A subject is
// evaluated only on complete data; the fingerprints of everything evaluated are returned so the store can clear active
// events that no longer fire (and leave alone those that could not be evaluated).
import { addDays } from '../sync/plan.ts';
import type { MonitoringInputs, Subject } from './inputs.ts';
import { type Change, checkMetric, type Direction, type Minimums } from './rules.ts';
import { completeDays, daysOf, METRICS, type Metric, type Series, siteSeries, subjectSeries, totals, windows } from './series.ts';
import { MAX_EVENTS_PER_EVALUATION, MONITOR_RULE_VERSION, type MonitoringThresholds } from './thresholds.ts';

export type Scope = 'site' | 'page' | 'query';
export type Outcome = 'evaluated' | 'insufficient_history' | 'incomplete_data' | 'no_data';

export type Detection = Change & {
  fingerprint: string;
  scope: Scope;
  subjectKey: string | null;
  subjectQuery: string | null;
  subjectPage: string | null;
  monitored: boolean;
};

export type Evaluation = {
  outcome: Outcome;
  detail: string;
  dataThrough: string | null;
  windows: ReturnType<typeof windows> | null;
  subjectsEvaluated: number;
  detections: Detection[];
  evaluated: string[];
  thresholds: MonitoringThresholds;
};

const DIRECTIONS: Direction[] = ['decline', 'improvement'];

export async function fingerprint(scope: Scope, subjectKey: string | null, metric: Metric, direction: Direction): Promise<string> {
  const major = MONITOR_RULE_VERSION.split('.')[0];
  const bytes = new TextEncoder().encode([major, scope, subjectKey ?? '-', metric, direction].join('|'));
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function validSubject(subject: Subject): boolean {
  if (subject.scope === 'query') return !!subject.query && subject.query.length <= 500;
  return !!subject.page && /^https?:\/\//i.test(subject.page) && subject.page.length <= 2048;
}

const RANK: Record<string, number> = { high: 0, medium: 1, low: 2 };
function priority(detection: Detection): number[] {
  return [detection.scope === 'site' ? 0 : 1, detection.monitored ? 0 : 1, RANK[detection.severity],
    -Math.abs(detection.relative ?? detection.absolute)];
}
function compare(a: Detection, b: Detection): number {
  const pa = priority(a);
  const pb = priority(b);
  for (let i = 0; i < pa.length; i += 1) if (pa[i] !== pb[i]) return pa[i] - pb[i];
  return a.fingerprint < b.fingerprint ? -1 : 1;
}

function shortDate(date: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

type Target = { scope: Scope; subject: Subject | null; series: Series; min: Minimums };

async function check(target: Target, w: ReturnType<typeof windows>, thresholds: MonitoringThresholds, out: { detections: Detection[]; evaluated: string[] }) {
  const key = target.subject?.key ?? null;
  let evaluable = false;
  for (const metric of METRICS) {
    const result = checkMetric(target.series, w, metric, target.min, thresholds);
    if (!result.evaluable) continue;
    evaluable = true;
    for (const direction of DIRECTIONS) out.evaluated.push(await fingerprint(target.scope, key, metric, direction));
    if (result.change) {
      out.detections.push({ ...result.change, fingerprint: await fingerprint(target.scope, key, metric, result.change.direction),
        scope: target.scope, subjectKey: key, subjectQuery: target.subject?.scope === 'query' ? target.subject.query : null,
        subjectPage: target.subject?.scope === 'page' ? target.subject.page : null, monitored: target.subject?.monitored ?? false });
    }
  }
  return evaluable;
}

export async function evaluateMonitoring(inputs: MonitoringInputs, end: string | null, thresholds: MonitoringThresholds): Promise<Evaluation> {
  const empty = { windows: null, subjectsEvaluated: 0, detections: [], evaluated: [], thresholds };
  const fetched = inputs.site.filter((day) => day.fetched).map((day) => day.date).sort();
  if (!end || fetched.length === 0) {
    return { ...empty, outcome: 'no_data', dataThrough: null, detail: 'No final Search Console data has been collected yet.' };
  }
  const w = windows(end);
  const site = siteSeries(inputs.site);
  if (!totals(site, w.current) || !totals(site, w.baseline)) {
    const first = fetched[0];
    const missing = [...daysOf(w.baseline), ...daysOf(w.current)].filter((day) => !site.get(day));
    return first > w.baseline.start
      ? { ...empty, outcome: 'insufficient_history', dataThrough: end, windows: w,
        detail: `Monitoring compares two complete weeks of final data (14 days). Data starts ${shortDate(first)}; the first evaluation is possible with data through ${shortDate(addDays(first, 13))}.` }
      : { ...empty, outcome: 'incomplete_data', dataThrough: end, windows: w,
        detail: `${missing.length} of the 14 days compared have no data collected yet (first: ${shortDate(missing[0])}). Missing days are never counted as zero, so nothing was evaluated.` };
  }

  const out = { detections: [] as Detection[], evaluated: [] as string[] };
  await check({ scope: 'site', subject: null, series: site, min: { clicks: thresholds.site_min_clicks, impressions: thresholds.site_min_impressions } }, w, thresholds, out);
  const allDays = daysOf({ start: w.baseline28.start, end });
  const complete = { query: completeDays(inputs.coverage.query), page: completeDays(inputs.coverage.page) };
  const subjectMin = { clicks: thresholds.subject_min_clicks, impressions: thresholds.subject_min_impressions };
  let subjects = 0;
  for (const subject of inputs.subjects.filter(validSubject)) {
    const series = subjectSeries(subject, complete[subject.scope], allDays);
    if (await check({ scope: subject.scope, subject, series, min: subjectMin }, w, thresholds, out)) subjects += 1;
  }

  const ranked = out.detections.sort(compare);
  const kept = ranked.slice(0, MAX_EVENTS_PER_EVALUATION);
  // Events over the cap are neither stored nor cleared this time.
  const dropped = new Set(ranked.slice(MAX_EVENTS_PER_EVALUATION).map((detection) => detection.fingerprint));
  const siteTotals = { current: totals(site, w.current), baseline: totals(site, w.baseline) };
  const quiet = siteTotals.current?.impressions === 0 && siteTotals.baseline?.impressions === 0;
  const range = `${shortDate(w.current.start)}–${shortDate(w.current.end)} compared with ${shortDate(w.baseline.start)}–${shortDate(w.baseline.end)}`;
  return {
    outcome: 'evaluated', dataThrough: end, windows: w, subjectsEvaluated: subjects + 1, thresholds,
    detections: kept, evaluated: out.evaluated.filter((value) => !dropped.has(value)),
    detail: quiet
      ? `${range}: no impressions in either week, so there is no search activity to compare yet.`
      : `${range} (same weekdays) for the site and ${subjects} pages and queries: ${kept.length} change${kept.length === 1 ? '' : 's'} met the rules.`,
  };
}
