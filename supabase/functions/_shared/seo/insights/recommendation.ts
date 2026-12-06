// The recommendation shape the engine produces (seo-v1) and the shared helpers the rules use. Recommendations carry
// their evidence, sources, period, priority (with the reason), next action and limitations. Text never contains
// URLs; the subject page travels in subject_page and is masked for members by the database.

export const ENGINE_VERSION = 'seo-v1';

export type RecommendationType = 'low_ctr' | 'near_first_page' | 'declining_performance' | 'metadata_alignment' | 'possible_overlap'
  | 'weak_metadata' | 'technical_issue_with_demand' | 'intent_mismatch' | 'topic_coverage';
export type Priority = 'high' | 'medium' | 'low';
export type Source = 'search_console' | 'website_audit' | 'business_context' | 'intent_inference' | 'content_candidates';

export type Draft = {
  type: RecommendationType;
  /** Stable identity: the same issue on the same subject keeps its id across generations. */
  subjectKey: string;
  priority: Priority;
  priority_basis: string;
  subject_kind: 'query' | 'page' | 'query_page' | 'topic';
  subject_query: string | null;
  subject_topic: string | null;
  subject_page: string | null;
  subject_page_key_hash: string | null;
  audit_page_id: string | null;
  title: string;
  explanation: string;
  next_action: string;
  limitations: string[];
  evidence: Record<string, unknown>;
  sources: Source[];
  usesPeriod: boolean;
};

export type Recommendation = Omit<Draft, 'subjectKey' | 'usesPeriod'> & {
  fingerprint: string;
  period_start: string | null;
  period_end: string | null;
  compare_start: string | null;
  compare_end: string | null;
};

export const SEARCH_CONSOLE_LIMITATIONS = {
  sampled: 'Search Console reports top rows only; low-volume queries and pages may be missing.',
  position: 'Average position is impression-weighted over the period, not a live ranking.',
  impressions: 'Impressions are how often the site was shown in Google results, not total search volume.',
} as const;

export const DEMAND = { high: 1000, medium: 100 } as const;

export function demandPriority(impressions: number): { priority: Priority; basis: string } {
  if (impressions >= DEMAND.high) return { priority: 'high', basis: `${formatCount(impressions)} impressions in the period (≥ ${DEMAND.high}).` };
  if (impressions >= DEMAND.medium) return { priority: 'medium', basis: `${formatCount(impressions)} impressions in the period (≥ ${DEMAND.medium}).` };
  return { priority: 'low', basis: `${formatCount(impressions)} impressions in the period (< ${DEMAND.medium}).` };
}

export function formatCount(value: number): string {
  return Math.round(value).toLocaleString('en-US');
}

export function formatPercent(ratio: number): string {
  return `${(ratio * 100).toFixed(ratio < 0.1 ? 1 : 0)}%`;
}

export function formatPosition(position: number): string {
  return position.toFixed(1);
}

/** Text fields bounded to the database limits; titles and explanations never carry URLs. */
export function clip(value: string, max: number): string {
  return value.length <= max ? value : `${value.slice(0, max - 1)}…`;
}

/** A query quoted for display in recommendation text. */
export function quoted(query: string): string {
  return `“${clip(query, 80)}”`;
}

export function ratio(numerator: number, denominator: number): number | null {
  return denominator > 0 ? numerator / denominator : null;
}

export function urlPath(url: string): string {
  try {
    return new URL(url).pathname.toLowerCase();
  } catch {
    return '';
  }
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function finalize(draft: Draft, period: { start: string; end: string; compareStart: string; compareEnd: string } | null):
  Promise<Recommendation> {
  const { subjectKey, usesPeriod, ...rest } = draft;
  const withPeriod = usesPeriod && period;
  return {
    ...rest,
    title: clip(rest.title, 200),
    explanation: clip(rest.explanation, 1000),
    next_action: clip(rest.next_action, 500),
    priority_basis: clip(rest.priority_basis, 300),
    subject_query: rest.subject_query ? clip(rest.subject_query, 500) : null,
    subject_topic: rest.subject_topic ? clip(rest.subject_topic, 200) : null,
    limitations: rest.limitations.slice(0, 6),
    sources: [...new Set(rest.sources)].slice(0, 5),
    fingerprint: await sha256Hex(`${draft.type}|${subjectKey}`),
    period_start: withPeriod ? period.start : null,
    period_end: withPeriod ? period.end : null,
    compare_start: withPeriod && rest.type === 'declining_performance' ? period.compareStart : null,
    compare_end: withPeriod && rest.type === 'declining_performance' ? period.compareEnd : null,
  };
}
