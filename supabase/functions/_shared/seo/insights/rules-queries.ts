// Query rules (seo-v2): low CTR for the position, near the first page (striking distance), metadata alignment and
// intent mismatch. Every threshold is listed here or in thresholds.ts and repeated in the recommendation evidence.
import { auditPageFor, type EngineContext, h1Of, isBrandQuery } from './context.ts';
import { pageIntentHint } from './intent.ts';
import { demandPriority, type Draft, formatCount, formatPercent, formatPosition, type Priority, quoted, ratio,
  SEARCH_CONSOLE_LIMITATIONS, urlPath } from './recommendation.ts';
import { significantStems, stemSet } from './text.ts';

// Fixed parts of the rules; the minimum impressions and the striking-distance range are project thresholds (thresholds.ts).
export const QUERY_RULES = {
  lowCtr: { maxPosition: 10, medianMinImpressions: 20, minBucketSize: 5, factor: 0.5 },
  nearFirstPage: { minPosition: 10 },
} as const;

type QueryRow = NonNullable<EngineContext['search']>['queries'][number];

const BUCKETS = [{ label: '1–3', max: 3 }, { label: '4–6', max: 6 }, { label: '7–10', max: 10 }];
const bucketOf = (position: number) => BUCKETS.findIndex((bucket) => position <= bucket.max);

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function landing(context: EngineContext, query: string) {
  const row = context.landingPages.get(query)?.[0] ?? null;
  return { row, page: row ? auditPageFor(context, row.page_key_hash) : null };
}

const isBrand = isBrandQuery;

function lowCtr(context: EngineContext, queries: QueryRow[]): Draft[] {
  const rule = QUERY_RULES.lowCtr;
  const samples: number[][] = BUCKETS.map(() => []);
  for (const row of queries) {
    if (row.position === null || row.impressions < rule.medianMinImpressions) continue;
    const bucket = bucketOf(row.position);
    if (bucket >= 0) samples[bucket].push(row.clicks / row.impressions);
  }
  const medians = samples.map((values) => (values.length >= rule.minBucketSize ? median(values) : null));
  const drafts: Draft[] = [];
  for (const row of queries) {
    if (row.position === null || row.impressions < context.thresholds.min_query_impressions || row.position > rule.maxPosition) continue;
    const bucket = bucketOf(row.position);
    const reference = bucket >= 0 ? medians[bucket] : null;
    const ctr = row.clicks / row.impressions;
    if (reference === null || reference <= 0 || ctr >= rule.factor * reference) continue;
    const gap = row.impressions * (reference - ctr);
    const priority: Priority = gap >= 50 ? 'high' : gap >= 10 ? 'medium' : 'low';
    const target = landing(context, row.query);
    drafts.push({
      type: 'low_ctr', subjectKey: row.query, priority,
      priority_basis: `About ${formatCount(gap)} fewer clicks than the site's median CTR for positions ${BUCKETS[bucket].label} would give.`,
      subject_kind: 'query', subject_query: row.query, subject_topic: null, subject_page: target.row?.page ?? null,
      subject_page_key_hash: target.row?.page_key_hash ?? null, audit_page_id: target.page?.id ?? null,
      title: `Low click-through rate for ${quoted(row.query)}`,
      explanation: `This query had ${formatCount(row.impressions)} impressions at an average position of ${formatPosition(row.position)} `
        + `but a CTR of ${formatPercent(ctr)}, under half the site's median of ${formatPercent(reference)} for positions `
        + `${BUCKETS[bucket].label} (${samples[bucket].length} queries).`,
      next_action: 'Review the title and meta description of the main landing page: do they describe what someone searching this query wants?',
      limitations: [SEARCH_CONSOLE_LIMITATIONS.position, 'CTR also depends on result features (ads, snippets, maps) that Search Console does not report.',
        'The comparison is with this site’s own queries, not an industry benchmark.'],
      evidence: { clicks: row.clicks, impressions: row.impressions, ctr, position: row.position, position_bucket: BUCKETS[bucket].label,
        bucket_median_ctr: reference, bucket_queries: samples[bucket].length, threshold_factor: rule.factor,
        threshold_min_impressions: context.thresholds.min_query_impressions },
      sources: ['search_console'], usesPeriod: true,
    });
  }
  return drafts;
}

function nearFirstPage(context: EngineContext, queries: QueryRow[]): Draft[] {
  const minPosition = QUERY_RULES.nearFirstPage.minPosition;
  const { striking_max_position: maxPosition, striking_min_impressions: minImpressions } = context.thresholds;
  return queries.filter((row) => row.position !== null && row.position > minPosition && row.position <= maxPosition
    && row.impressions >= minImpressions && !isBrand(context, row.query)).map((row) => {
    const target = landing(context, row.query);
    const demand = demandPriority(row.impressions);
    return {
      type: 'near_first_page', subjectKey: row.query, priority: demand.priority, priority_basis: demand.basis,
      subject_kind: 'query', subject_query: row.query, subject_topic: null, subject_page: target.row?.page ?? null,
      subject_page_key_hash: target.row?.page_key_hash ?? null, audit_page_id: target.page?.id ?? null,
      title: `${quoted(row.query)} averages position ${formatPosition(row.position ?? 0)}`,
      explanation: `This query had ${formatCount(row.impressions)} impressions at an average position of ${formatPosition(row.position ?? 0)}, `
        + 'just past the first page of results. Pages in this range are often the closest to gaining clicks.',
      next_action: 'Check that the landing page answers this query directly and that related pages link to it with descriptive anchor text.',
      limitations: [SEARCH_CONSOLE_LIMITATIONS.position, SEARCH_CONSOLE_LIMITATIONS.impressions, 'Moving up is not guaranteed by any change.'],
      evidence: { clicks: row.clicks, impressions: row.impressions, position: row.position, position_range: `${minPosition}–${maxPosition}`,
        threshold_min_impressions: minImpressions },
      sources: ['search_console'], usesPeriod: true,
    } satisfies Draft;
  });
}

function metadataAlignment(context: EngineContext, queries: QueryRow[]): Draft[] {
  const drafts: Draft[] = [];
  for (const row of queries) {
    if (row.impressions < context.thresholds.min_query_impressions || isBrand(context, row.query)) continue;
    const wanted = significantStems(row.query);
    const target = landing(context, row.query);
    if (wanted.length === 0 || !target.row || !target.page || !target.page.title) continue;
    const present = stemSet(target.page.title, ...h1Of(target.page));
    if (wanted.some((item) => present.has(item))) continue;
    const demand = demandPriority(row.impressions);
    drafts.push({
      type: 'metadata_alignment', subjectKey: `${row.query}|${target.row.page_key_hash ?? target.row.page}`, priority: demand.priority,
      priority_basis: demand.basis, subject_kind: 'query_page', subject_query: row.query, subject_topic: null,
      subject_page: target.row.page, subject_page_key_hash: target.row.page_key_hash, audit_page_id: target.page.id,
      title: `Main landing page for ${quoted(row.query)} does not mention it`,
      explanation: `Google most often showed this page for the query (${formatCount(target.row.impressions)} impressions), but none of `
        + 'the query’s words appear in its title or main heading.',
      next_action: 'If the page is the right answer for this query, describe that topic in the title and main heading; if not, consider which page should be.',
      limitations: ['Only the title and H1 from the latest audit were compared; page body text is not stored.',
        'Words are compared after light stemming (plurals); synonyms are not recognised.', SEARCH_CONSOLE_LIMITATIONS.sampled],
      evidence: { query_impressions: row.impressions, landing_page_impressions: target.row.impressions, query_terms: wanted,
        title: target.page.title, h1: h1Of(target.page).slice(0, 3) },
      sources: ['search_console', 'website_audit'], usesPeriod: true,
    });
  }
  return drafts;
}

function intentMismatch(context: EngineContext, queries: QueryRow[]): Draft[] {
  const drafts: Draft[] = [];
  for (const row of queries) {
    if (row.impressions < context.thresholds.min_query_impressions || isBrand(context, row.query)) continue;
    const intent = context.intents.get(row.query);
    if (!intent || intent.signals.some((signal) => signal.kind === 'landing_page')) continue;
    if (intent.intent !== 'informational' && intent.intent !== 'transactional') continue;
    const target = landing(context, row.query);
    const hint = target.row ? pageIntentHint(urlPath(target.row.page)) : null;
    const opposite = intent.intent === 'informational' ? 'transactional' : 'informational';
    if (!target.row || !hint || hint.suggests !== opposite) continue;
    const demand = demandPriority(row.impressions);
    drafts.push({
      type: 'intent_mismatch', subjectKey: `${row.query}|${target.row.page_key_hash ?? target.row.page}`, priority: demand.priority,
      priority_basis: demand.basis, subject_kind: 'query_page', subject_query: row.query, subject_topic: null,
      subject_page: target.row.page, subject_page_key_hash: target.row.page_key_hash, audit_page_id: target.page?.id ?? null,
      title: `Possible intent mismatch for ${quoted(row.query)}`,
      explanation: `The query’s wording suggests ${intent.intent} intent (${intent.signals.map((signal) => signal.value).slice(0, 3).join(', ')}), `
        + `but its main landing page looks ${hint.suggests} from its address (${hint.value}).`,
      next_action: intent.intent === 'informational'
        ? 'Consider whether an explanatory page would serve this query better, linking to the offer where relevant.'
        : 'Consider whether a product, pricing or booking page would serve this query better than the current landing page.',
      limitations: ['Intent is inferred from wording rules and the page address only; it is not provider data.',
        'The page’s content was not read; its address can be misleading.', SEARCH_CONSOLE_LIMITATIONS.sampled],
      evidence: { impressions: row.impressions, clicks: row.clicks, query_intent: intent.intent, query_signals: intent.signals,
        page_hint: hint.value, page_suggests: hint.suggests, ctr: ratio(row.clicks, row.impressions) },
      sources: ['search_console', 'intent_inference'], usesPeriod: true,
    });
  }
  return drafts;
}

export function queryRules(context: EngineContext): Draft[] {
  const queries = context.search?.queries ?? [];
  if (queries.length === 0) return [];
  // Where the landing page looks like the wrong kind of page, retitling it would be the wrong advice: the intent
  // mismatch replaces the alignment recommendation for that query and page.
  const mismatches = intentMismatch(context, queries);
  const mismatched = new Set(mismatches.map((draft) => draft.subjectKey));
  return [...lowCtr(context, queries), ...nearFirstPage(context, queries),
    ...metadataAlignment(context, queries).filter((draft) => !mismatched.has(draft.subjectKey)), ...mismatches];
}
