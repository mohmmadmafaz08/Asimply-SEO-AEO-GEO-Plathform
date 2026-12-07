// Change rules (seo-v2): emerging and declining queries, comparing the current period with the previous one of equal
// length. They run only when every day of both periods was fetched for the query dimension, so a missing day is never
// read as a gain or a loss. Each declining query states which measured signal moved; it never claims a cause.
import { auditPageFor, type EngineContext, isBrandQuery } from './context.ts';
import { demandPriority, type Draft, formatCount, formatPercent, formatPosition, type Priority, quoted, ratio,
  SEARCH_CONSOLE_LIMITATIONS } from './recommendation.ts';

export const CHANGE_RULES = {
  /** A position change of at least this many places counts as a position change. */
  positionShift: 3,
  /** Impressions at or below this share of the previous period count as an impressions drop. */
  impressionsRatio: 0.6,
} as const;

type Signals = { clicks: number; impressions: number; position: number | null };

export type DeclineSignal = 'not_shown' | 'position' | 'impressions' | 'ctr';

/** Which measured signal accounts for a decline, in a fixed order of checks. */
export function declineSignal(current: Signals, previous: Signals): { signal: DeclineSignal; text: string } {
  if (current.impressions === 0) {
    return { signal: 'not_shown', text: 'The site received no impressions for it in the current period.' };
  }
  if (current.position !== null && previous.position !== null && current.position - previous.position >= CHANGE_RULES.positionShift) {
    return { signal: 'position', text: `Its average position moved from ${formatPosition(previous.position)} to ${formatPosition(current.position)}.` };
  }
  if (previous.impressions > 0 && current.impressions <= CHANGE_RULES.impressionsRatio * previous.impressions) {
    return { signal: 'impressions', text: `Impressions fell from ${formatCount(previous.impressions)} to ${formatCount(current.impressions)} while `
      + 'the average position held, which is consistent with lower demand or seasonality.' };
  }
  const before = ratio(previous.clicks, previous.impressions);
  const now = ratio(current.clicks, current.impressions);
  return { signal: 'ctr', text: `Impressions and position held, but CTR moved from ${before === null ? '—' : formatPercent(before)} to `
    + `${now === null ? '—' : formatPercent(now)}; the result may be drawing fewer clicks.` };
}

function lostPriority(lost: number): Priority {
  return lost >= 100 ? 'high' : lost >= 30 ? 'medium' : 'low';
}

const COMPARISON_LIMITATIONS = ['Two adjacent periods are compared; seasonality and changes in demand are not modelled.',
  SEARCH_CONSOLE_LIMITATIONS.sampled];

function landingFor(context: EngineContext, query: string) {
  const row = context.landingPages.get(query)?.[0] ?? context.previousLandingPages.get(query)?.[0] ?? null;
  return { page: row?.page ?? null, hash: row?.page_key_hash ?? null, auditId: auditPageFor(context, row?.page_key_hash ?? null)?.id ?? null };
}

function emerging(context: EngineContext): Draft[] {
  const min = context.thresholds.emerging_min_impressions;
  return (context.search?.queries ?? []).filter((row) => (row.prev_impressions ?? 0) === 0 && row.impressions >= min
    && !isBrandQuery(context, row.query)).map((row) => {
    const demand = demandPriority(row.impressions);
    const target = landingFor(context, row.query);
    return {
      type: 'emerging_query', subjectKey: row.query, priority: demand.priority, priority_basis: demand.basis, subject_kind: 'query',
      subject_query: row.query, subject_topic: null, subject_page: target.page, subject_page_key_hash: target.hash, audit_page_id: target.auditId,
      title: `New query: ${quoted(row.query)}`,
      explanation: `The site was shown ${formatCount(row.impressions)} times for this query${row.position === null ? '' : ` at an average position of ${formatPosition(row.position)}`}`
        + ` and had ${formatCount(row.clicks)} clicks; it had no impressions in the previous period of equal length.`,
      next_action: 'Check that the page Google shows for it answers the query well, and decide whether the topic deserves more coverage.',
      limitations: [...COMPARISON_LIMITATIONS, 'A query can appear briefly and disappear again; watch it over the next period.'],
      evidence: { clicks: row.clicks, impressions: row.impressions, position: row.position, previous_impressions: 0,
        threshold_min_impressions: min },
      sources: ['search_console'], usesPeriod: true, usesComparison: true,
    } satisfies Draft;
  });
}

function declining(context: EngineContext): Draft[] {
  const { change_min_clicks: minClicks, change_drop_ratio: dropRatio } = context.thresholds;
  const current = (context.search?.queries ?? []).filter((row) => row.prev_clicks !== null && row.prev_clicks >= minClicks
    && row.clicks <= dropRatio * row.prev_clicks).map((row) => ({ query: row.query, now: { clicks: row.clicks, impressions: row.impressions,
      position: row.position }, before: { clicks: row.prev_clicks ?? 0, impressions: row.prev_impressions ?? 0, position: row.prev_position } }));
  const vanished = (context.search?.queries_lost ?? []).filter((row) => row.prev_clicks >= minClicks).map((row) => ({ query: row.query,
    now: { clicks: 0, impressions: 0, position: null }, before: { clicks: row.prev_clicks, impressions: row.prev_impressions, position: row.prev_position } }));
  return [...current, ...vanished].map(({ query, now, before }) => {
    const lost = before.clicks - now.clicks;
    const signal = declineSignal(now, before);
    const target = landingFor(context, query);
    return {
      type: 'declining_query', subjectKey: query, priority: lostPriority(lost), priority_basis: `${formatCount(lost)} fewer clicks than the previous period.`,
      subject_kind: 'query', subject_query: query, subject_topic: null, subject_page: target.page, subject_page_key_hash: target.hash,
      audit_page_id: target.auditId,
      title: `Clicks fell ${formatPercent(1 - now.clicks / before.clicks)} for ${quoted(query)}`,
      explanation: `This query had ${formatCount(now.clicks)} clicks, down from ${formatCount(before.clicks)} in the previous period of equal length. ${signal.text}`,
      next_action: signal.signal === 'ctr' ? 'Compare the landing page’s title and description with what now appears in the results for this query.'
        : signal.signal === 'impressions' ? 'Check whether demand for the topic changed (for example seasonally) before changing the page.'
        : 'Check the landing page for recent changes, technical issues or a competing page on the site.',
      limitations: COMPARISON_LIMITATIONS,
      evidence: { clicks: now.clicks, previous_clicks: before.clicks, impressions: now.impressions, previous_impressions: before.impressions,
        position: now.position, previous_position: before.position, signal: signal.signal, threshold_ratio: dropRatio,
        threshold_min_previous_clicks: minClicks },
      sources: ['search_console'], usesPeriod: true, usesComparison: true,
    } satisfies Draft;
  });
}

export function changeRules(context: EngineContext): Draft[] {
  return context.comparableQueries ? [...emerging(context), ...declining(context)] : [];
}
