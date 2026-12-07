// Indexing rule (seo-v2): compares what Google reports through URL Inspection (stored results only; the engine never
// calls Google) with Asimply's own audit and with search demand. Google's report and Asimply's findings are always
// named separately in the text and the evidence.
import { auditPageFor, type EngineContext } from './context.ts';
import type { Inspection } from './inputs.ts';
import { demandPriority, type Draft, formatCount, type Priority, type Source } from './recommendation.ts';

type Demand = { impressions: number; clicks: number; page: string };

function demandByKey(context: EngineContext): Map<string, Demand> {
  const map = new Map<string, Demand>();
  for (const row of context.search?.pages ?? []) {
    if (row.page_key_hash) map.set(row.page_key_hash, { impressions: row.impressions, clicks: row.clicks, page: row.page });
  }
  return map;
}

const label = (value: string | null) => (value ? value.toLowerCase().replace(/_/g, ' ') : 'not reported');

/** The conflicts between Google's report and the audit, in plain words. */
export function indexingProblems(inspection: Inspection, auditIndexability: string | null, demand: Demand | null): string[] {
  const problems: string[] = [];
  const googleIndexed = inspection.verdict === 'PASS';
  if (inspection.verdict && inspection.verdict !== 'PASS' && inspection.verdict !== 'VERDICT_UNSPECIFIED'
    && (auditIndexability === 'indexable' || (demand?.impressions ?? 0) > 0)) {
    problems.push(`Google reports the page as not indexed (${inspection.coverage_state ?? label(inspection.verdict)})`
      + (auditIndexability === 'indexable' ? ', while Asimply’s audit found it indexable' : ''));
  }
  if (googleIndexed && auditIndexability === 'non_indexable') {
    problems.push('Google reports the page as indexed, while Asimply’s latest audit found it not indexable (a recent change, or an unintended block)');
  }
  if (inspection.canonical_match === false) problems.push('Google selected a different canonical URL than the one the page declares');
  return problems;
}

export function indexingRules(context: EngineContext): Draft[] {
  const demand = demandByKey(context);
  const drafts: Draft[] = [];
  for (const [key, inspection] of context.inspections) {
    const page = auditPageFor(context, key);
    const search = demand.get(key) ?? null;
    const problems = indexingProblems(inspection, page?.indexability ?? null, search);
    if (problems.length === 0) continue;
    const ranked = search ? demandPriority(search.impressions) : null;
    const priority: Priority = ranked ? (ranked.priority === 'low' ? 'medium' : ranked.priority) : 'low';
    const sources: Source[] = ['url_inspection', ...(page ? ['website_audit' as const] : []), ...(search ? ['search_console' as const] : [])];
    drafts.push({
      type: 'indexing_conflict', subjectKey: key, priority,
      priority_basis: ranked ? `${ranked.basis} Indexing questions on pages people already find are raised to at least medium.`
        : 'No Search Console impressions matched to this page.',
      subject_kind: 'page', subject_query: null, subject_topic: null, subject_page: search?.page ?? page?.url ?? null, subject_page_key_hash: key,
      audit_page_id: page?.id ?? null,
      title: 'Google’s index status differs from the audit or the page’s canonical',
      explanation: `${problems.join('. ')}.${search ? ` The page had ${formatCount(search.impressions)} impressions in the period.` : ''}`,
      next_action: 'Check the page’s robots directives, canonical tag and status code; once fixed, request indexing in Search Console and inspect the URL again.',
      limitations: ['URL Inspection reports Google’s indexed version at the time of inspection; it can lag behind the live page.',
        'Asimply’s audit reflects the page when it was crawled.'],
      evidence: { google_verdict: inspection.verdict, google_coverage_state: inspection.coverage_state,
        google_indexing_state: inspection.indexing_state, google_robots_txt_state: inspection.robots_txt_state,
        google_page_fetch_state: inspection.page_fetch_state, google_last_crawl: inspection.last_crawl_time,
        google_canonical_matches_declared: inspection.canonical_match, inspected_at: inspection.inspected_at,
        asimply_indexability: page?.indexability ?? null, impressions: search?.impressions ?? null },
      sources, usesPeriod: Boolean(search),
    });
  }
  return drafts;
}
