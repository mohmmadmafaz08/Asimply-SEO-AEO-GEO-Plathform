// Indexing rule (seo-v3): compares what Google reports through URL Inspection (stored results only; the engine never
// calls Google) with Asimply's own audit and with search demand. Google's report and Asimply's findings are always
// named separately in the text and the evidence.
import { auditPageFor, type EngineContext } from './context.ts';
import type { AuditPage, Inspection } from './inputs.ts';
import { demandPriority, type Draft, formatCount, quoted, type Source, urlPath } from './recommendation.ts';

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

type Wording = Pick<Draft, 'title' | 'explanation' | 'next_action' | 'priority' | 'priority_basis'>;

/**
 * Google has not indexed a page that the audit found indexable and that has no impressions. Nothing to repair was found,
 * so the advice is about discovery (Google does not know the address) or about the page itself (Google knows it).
 */
function notIndexed(inspection: Inspection, page: AuditPage, siteUnseen: boolean): Wording {
  const home = page.depth === 0 || urlPath(page.url) === '/';
  const unknown = /unknown to google/i.test(inspection.coverage_state ?? '');
  const state = inspection.coverage_state ?? label(inspection.verdict);
  return {
    title: home ? 'Google has not indexed the homepage' : `Google has not indexed ${quoted(page.title ?? 'a page')}`,
    explanation: `Google’s URL Inspection reports ${quoted(state)}, so the page cannot appear in Google results. Asimply’s audit fetched it and found `
      + `nothing on the page that blocks indexing. ${unknown ? 'Google has not discovered this address yet, which is common for a new website.'
        : 'Google knows this address but has not added it to its index.'}`,
    next_action: unknown
      ? 'In Google Search Console, open URL Inspection for this address and choose “Request indexing”. Also submit a sitemap there, and link to the site from '
        + 'places Google already visits, such as your social and business profiles.'
      : 'Work through the audit findings for this page, make its content more specific and link to it from your other pages. Then request indexing in Search Console.',
    priority: home ? 'high' : 'medium',
    priority_basis: home ? 'The homepage is the entry to the site; while it is not indexed, search visibility is very limited.'
      : siteUnseen ? 'The site has no search impressions yet, and a page that is not indexed cannot get any.' : 'A page that is not indexed cannot get impressions.',
  };
}

function conflict(problems: string[], demand: Demand | null): Wording {
  const ranked = demand ? demandPriority(demand.impressions) : null;
  return {
    title: 'Google’s index status differs from the audit or the page’s canonical',
    explanation: `${problems.join('. ')}.${demand ? ` The page had ${formatCount(demand.impressions)} impressions in the period.` : ''}`,
    next_action: 'Check the page’s robots directives, canonical tag and status code; once fixed, request indexing in Search Console and inspect the URL again.',
    priority: ranked ? (ranked.priority === 'low' ? 'medium' : ranked.priority) : 'low',
    priority_basis: ranked ? `${ranked.basis} Indexing questions on pages people already find are raised to at least medium.`
      : 'No Search Console impressions matched to this page.',
  };
}

export function indexingRules(context: EngineContext): Draft[] {
  const demand = demandByKey(context);
  const siteUnseen = context.search?.current.impressions === 0;
  const drafts: Draft[] = [];
  for (const [key, inspection] of context.inspections) {
    const page = auditPageFor(context, key);
    const search = demand.get(key) ?? null;
    const problems = indexingProblems(inspection, page?.indexability ?? null, search);
    if (problems.length === 0) continue;
    const undiscovered = page?.indexability === 'indexable' && inspection.verdict !== 'PASS' && inspection.canonical_match !== false
      && (search?.impressions ?? 0) === 0;
    const sources: Source[] = ['url_inspection', ...(page ? ['website_audit' as const] : []), ...(search ? ['search_console' as const] : [])];
    drafts.push({
      type: 'indexing_conflict', subjectKey: key, ...(page && undiscovered ? notIndexed(inspection, page, siteUnseen) : conflict(problems, search)),
      subject_kind: 'page', subject_query: null, subject_topic: null, subject_page: search?.page ?? page?.url ?? null, subject_page_key_hash: key,
      audit_page_id: page?.id ?? null,
      limitations: ['URL Inspection reports Google’s indexed version at the time of inspection; it can lag behind the live page.',
        'Asimply’s audit reflects the page when it was crawled.', 'Requesting indexing does not guarantee that Google indexes a page.'],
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
