// Minimum evidence thresholds (seo-v2). Defaults are the engine's; a project may override them within the bounds
// below (public.seo_settings, validated here and again by seo_internal.valid_thresholds). The thresholds a generation
// used are stored with it (seo_insight_state.thresholds) and repeated in each recommendation's evidence.
import { z } from 'zod';

export const DEFAULT_THRESHOLDS = {
  /** Low CTR, metadata alignment, intent mismatch and content gaps consider queries from this many impressions. */
  min_query_impressions: 100,
  /** Striking distance: queries from this many impressions… */
  striking_min_impressions: 50,
  /** …averaging a position above 10 and at most this. */
  striking_max_position: 20,
  /** Emerging query: absent from the previous period, at least this many impressions now. */
  emerging_min_impressions: 50,
  /** Declining query or page: at least this many clicks in the previous period… */
  change_min_clicks: 20,
  /** …and at most this share of them in the current period. */
  change_drop_ratio: 0.6,
} as const;

export type ThresholdKey = keyof typeof DEFAULT_THRESHOLDS;
export type Thresholds = Record<ThresholdKey, number>;

export const THRESHOLD_BOUNDS: Record<ThresholdKey, { min: number; max: number; whole: boolean }> = {
  min_query_impressions: { min: 10, max: 100_000, whole: true },
  striking_min_impressions: { min: 10, max: 100_000, whole: true },
  striking_max_position: { min: 11, max: 50, whole: false },
  emerging_min_impressions: { min: 10, max: 100_000, whole: true },
  change_min_clicks: { min: 5, max: 100_000, whole: true },
  change_drop_ratio: { min: 0.1, max: 0.9, whole: false },
};

function bounded(key: ThresholdKey) {
  const { min, max, whole } = THRESHOLD_BOUNDS[key];
  const base = z.number().min(min).max(max);
  return (whole ? base.int() : base).optional();
}

export const thresholdOverridesSchema = z.object({
  min_query_impressions: bounded('min_query_impressions'),
  striking_min_impressions: bounded('striking_min_impressions'),
  striking_max_position: bounded('striking_max_position'),
  emerging_min_impressions: bounded('emerging_min_impressions'),
  change_min_clicks: bounded('change_min_clicks'),
  change_drop_ratio: bounded('change_drop_ratio'),
}).strict();

export type ThresholdOverrides = z.infer<typeof thresholdOverridesSchema>;

/** Defaults merged with valid overrides. Invalid stored overrides are ignored as a whole (defaults apply). */
export function effectiveThresholds(overrides: unknown): Thresholds {
  const parsed = thresholdOverridesSchema.safeParse(overrides ?? {});
  const valid = parsed.success ? parsed.data : {};
  const result: Thresholds = { ...DEFAULT_THRESHOLDS };
  for (const key of Object.keys(DEFAULT_THRESHOLDS) as ThresholdKey[]) {
    const value = valid[key];
    if (typeof value === 'number') result[key] = value;
  }
  return result;
}
