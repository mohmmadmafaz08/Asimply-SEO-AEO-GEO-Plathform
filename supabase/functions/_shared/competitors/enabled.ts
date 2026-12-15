import { siteScopeEnabled } from '../start-analysis.ts';

/**
 * Reading competitor websites is off by default. It is on only when the operator sets COMPETITOR_ANALYSIS=local AND the
 * function talks to a local Supabase stack (the same rule as full-site analysis). A hosted release additionally needs
 * the crawler information page that the user agent names (limits.ts) and an explicit approval.
 */
export const competitorAnalysisEnabled = (env: (name: string) => string | undefined): boolean =>
  siteScopeEnabled(env('COMPETITOR_ANALYSIS'), env('SUPABASE_URL'));
