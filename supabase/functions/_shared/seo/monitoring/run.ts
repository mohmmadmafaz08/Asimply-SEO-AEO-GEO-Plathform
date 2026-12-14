// Runs one monitoring evaluation for a project and stores it: take a generation, load inputs, evaluate the rules, attach
// investigation evidence to each detection, store atomically (public.seo_store_monitoring). Idempotent: evaluating the
// same data again updates the same events without counting new occurrences. The generation is taken before the inputs
// are loaded, so an evaluation that started earlier and finishes later is refused as stale and changes nothing.
import { z } from 'zod';
import { type Detection, type Evaluation, evaluateMonitoring } from './evaluate.ts';
import { monitoringInputsSchema } from './inputs.ts';
import { investigationSteps } from './steps.ts';
import type { Metric } from './series.ts';
import { MONITOR_RULE_VERSION, MIN_CONSISTENT_DAYS, resolveMonitoringThresholds, type MonitoringThresholds } from './thresholds.ts';

export type InvestigationQuery = { scope: Detection['scope']; subjectKey: string | null; current: { start: string; end: string };
  baseline: { start: string; end: string } };

export interface MonitoringStore {
  /** A generation later than that of every evaluation started before (public.seo_monitoring_begin). */
  begin(projectId: string): Promise<number>;
  lastFinalDay(projectId: string): Promise<string | null>;
  inputs(projectId: string, end: string): Promise<unknown>;
  investigation(projectId: string, query: InvestigationQuery): Promise<unknown>;
  save(projectId: string, payload: StorePayload): Promise<unknown>;
}

export type StorePayload = { generation: number; state: Record<string, unknown>; detected: Record<string, unknown>[]; evaluated: string[] };
/** stale: a newer evaluation was already stored, so this one changed nothing. */
export type MonitoringSummary = { outcome: Evaluation['outcome']; dataThrough: string | null; opened: number; updated: number; cleared: number;
  stale: boolean };

const storedSchema = z.object({ opened: z.number().int(), updated: z.number().int(), cleared: z.number().int(),
  stale: z.boolean().optional().default(false) });
// Investigation evidence is display data assembled in SQL; only its shape is checked here.
const investigationSchema = z.record(z.string(), z.unknown());

const RULE_TEXT: Record<Metric, (t: MonitoringThresholds) => string> = {
  clicks: (t) => `Clicks changed by at least ${Math.round(t.change_ratio * 100)}% and at least 5 clicks against the previous 7 days`,
  impressions: (t) => `Impressions changed by at least ${Math.round(t.change_ratio * 100)}% and at least 50 impressions against the previous 7 days`,
  ctr: (t) => `CTR (clicks divided by impressions) changed by at least ${Math.round(t.change_ratio * 100)}% and at least 0.5 percentage points against the previous 7 days`,
  position: (t) => `Average position (weighted by impressions) moved by at least ${t.position_change} positions against the previous 7 days`,
};

function evidenceOf(detection: Detection, evaluation: Evaluation, investigation: Record<string, unknown>) {
  const w = evaluation.windows!;
  return {
    ...investigation,
    rule_version: MONITOR_RULE_VERSION,
    rule: `${RULE_TEXT[detection.metric](evaluation.thresholds)}, on at least ${MIN_CONSISTENT_DAYS} of 7 days compared with the same weekday.`,
    baseline: `The baseline is ${w.baseline.start} to ${w.baseline.end}: the 7 days immediately before ${w.current.start} to ${w.current.end}, `
      + 'covering the same weekdays, so weekly patterns cancel out. Only final Search Console data is used.',
    thresholds: evaluation.thresholds,
    daily: detection.daily,
    days_consistent: detection.daysConsistent,
    steps: investigationSteps(detection, investigation),
    sustained: detection.sustained ? { ...detection.sustained, current_start: w.current28.start, current_end: w.current28.end,
      baseline_start: w.baseline28.start, baseline_end: w.baseline28.end, holds: detection.persistence === 'sustained_28_days' } : null,
    notes: [
      'Search Console clicks are clicks from Google Search results, not website sessions or visits.',
      'Average position is an impression-weighted average for the period, not a live ranking.',
      ...(detection.scope === 'site' ? ['Query and page rows exclude anonymized queries and are capped by Search Console, so they may not add up to the site totals.'] : []),
    ],
  };
}

function detectedRow(detection: Detection, evaluation: Evaluation, evidence: Record<string, unknown>) {
  const w = evaluation.windows!;
  return {
    fingerprint: detection.fingerprint, rule_version: MONITOR_RULE_VERSION, scope: detection.scope, metric: detection.metric,
    direction: detection.direction, subject_key: detection.subjectKey, subject_query: detection.subjectQuery, subject_page: detection.subjectPage,
    monitored: detection.monitored, severity: detection.severity, severity_basis: detection.severityBasis, persistence: detection.persistence,
    current_start: w.current.start, current_end: w.current.end, baseline_start: w.baseline.start, baseline_end: w.baseline.end,
    previous_value: detection.previous, current_value: detection.current, absolute_change: detection.absolute,
    relative_change: detection.relative, days_consistent: detection.daysConsistent, data_as_of: evaluation.dataThrough, evidence,
  };
}

export async function runMonitoring(store: MonitoringStore, projectId: string): Promise<MonitoringSummary> {
  const generation = z.number().int().positive().parse(await store.begin(projectId));
  const end = await store.lastFinalDay(projectId);
  const inputs = end ? monitoringInputsSchema.parse(await store.inputs(projectId, end))
    : { settings: null, site: [], coverage: {}, subjects: [] };
  const thresholds = resolveMonitoringThresholds(inputs.settings?.thresholds);
  const evaluation = await evaluateMonitoring(inputs, end, thresholds);
  const detected: Record<string, unknown>[] = [];
  for (const detection of evaluation.detections) {
    const w = evaluation.windows!;
    const investigation = investigationSchema.parse(await store.investigation(projectId,
      { scope: detection.scope, subjectKey: detection.subjectKey, current: w.current, baseline: w.baseline }) ?? {});
    detected.push(detectedRow(detection, evaluation, evidenceOf(detection, evaluation, investigation)));
  }
  const w = evaluation.windows;
  const stored = storedSchema.parse(await store.save(projectId, {
    generation,
    state: { rule_version: MONITOR_RULE_VERSION, outcome: evaluation.outcome, detail: evaluation.detail, data_through: evaluation.dataThrough,
      current_start: w?.current.start ?? null, current_end: w?.current.end ?? null, baseline_start: w?.baseline.start ?? null,
      baseline_end: w?.baseline.end ?? null, subjects_evaluated: evaluation.subjectsEvaluated, thresholds },
    detected,
    evaluated: evaluation.evaluated,
  }));
  return { outcome: evaluation.outcome, dataThrough: evaluation.dataThrough, ...stored };
}
