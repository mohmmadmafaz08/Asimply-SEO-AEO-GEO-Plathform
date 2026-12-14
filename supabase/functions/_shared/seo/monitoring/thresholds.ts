// Monitoring thresholds (monitor-v1). Defaults are the engine's; a project may override them within the bounds below
// (public.seo_monitoring_settings, validated here and again by seo_internal.valid_monitoring_thresholds). The thresholds
// an evaluation used are stored with it (seo_monitoring_state.thresholds) and repeated in each event's evidence.
import { z } from 'zod';

/** Rule version. Bump on any rule, threshold default, window or severity change (the major part enters fingerprints). */
export const MONITOR_RULE_VERSION = 'monitor-v1';

export const DEFAULT_MONITORING_THRESHOLDS = {
  /** Site clicks: a decline needs at least this many baseline clicks; an improvement this many current clicks. */
  site_min_clicks: 20,
  /** Site impressions (and the volume CTR and position need in both weeks). */
  site_min_impressions: 200,
  /** Relative change of clicks, impressions or CTR that counts as a change (0.25 = 25%). */
  change_ratio: 0.25,
  /** As site_min_clicks, for one page or query. */
  subject_min_clicks: 10,
  /** As site_min_impressions, for one page or query. */
  subject_min_impressions: 100,
  /** Average position change, in positions, that counts as a change. */
  position_change: 2,
} as const;

export type MonitoringThresholdKey = keyof typeof DEFAULT_MONITORING_THRESHOLDS;
export type MonitoringThresholds = Record<MonitoringThresholdKey, number>;

export const MONITORING_THRESHOLD_BOUNDS: Record<MonitoringThresholdKey, { min: number; max: number; whole: boolean }> = {
  site_min_clicks: { min: 5, max: 100_000, whole: true },
  site_min_impressions: { min: 50, max: 1_000_000, whole: true },
  change_ratio: { min: 0.1, max: 0.9, whole: false },
  subject_min_clicks: { min: 3, max: 100_000, whole: true },
  subject_min_impressions: { min: 20, max: 1_000_000, whole: true },
  position_change: { min: 0.5, max: 20, whole: false },
};

/** Fixed absolute floors (not configurable): a change smaller than this is never an event, whatever its percentage. */
export const ABSOLUTE_FLOORS = { clicks: 5, impressions: 50, ctr: 0.005 } as const;
/** A change must hold on at least this many of the 7 days (each compared with the same weekday a week earlier). */
export const MIN_CONSISTENT_DAYS = 5;
/** At most this many events are opened or updated per evaluation (site first, then monitored, then by severity). */
export const MAX_EVENTS_PER_EVALUATION = 40;

function bounded(key: MonitoringThresholdKey) {
  const { min, max, whole } = MONITORING_THRESHOLD_BOUNDS[key];
  const base = z.number().finite().min(min).max(max);
  return whole ? base.int() : base;
}

export const monitoringOverridesSchema = z.object({
  site_min_clicks: bounded('site_min_clicks').optional(),
  site_min_impressions: bounded('site_min_impressions').optional(),
  change_ratio: bounded('change_ratio').optional(),
  subject_min_clicks: bounded('subject_min_clicks').optional(),
  subject_min_impressions: bounded('subject_min_impressions').optional(),
  position_change: bounded('position_change').optional(),
}).strict();

export type MonitoringOverrides = z.infer<typeof monitoringOverridesSchema>;

/** Defaults with valid overrides applied. Invalid stored overrides (never expected: the database checks them) are ignored. */
export function resolveMonitoringThresholds(overrides: unknown): MonitoringThresholds {
  const parsed = monitoringOverridesSchema.safeParse(overrides ?? {});
  return { ...DEFAULT_MONITORING_THRESHOLDS, ...(parsed.success ? parsed.data : {}) };
}
