// Page and site rules (seo-v2): declining performance, possible overlap, weak metadata, technical issues on pages
// with search demand, and topic coverage of the business context.
import type { EngineContext } from './context.ts';
import { auditPageFor, h1Of } from './context.ts';
import type { AuditFinding, AuditPage } from './inputs.ts';
import { demandPriority, type Draft, formatCount, formatPercent, type Priority, quoted, SEARCH_CONSOLE_LIMITATIONS } from './recommendation.ts';
import { pageCoverage } from './coverage.ts';
import { stemSet, significantStems } from './text.ts';

// Fixed parts; the decline thresholds are project thresholds (change_min_clicks, change_drop_ratio in thresholds.ts).
export const PAGE_RULES = {
  overlap: { minQueryImpressions: 50, minPageImpressions: 10, minShare: 0.1 },
  technical: { severities: ['critical', 'high'], prefixes: ['availability.', 'indexability.', 'canonical.'] },
} as const;

const PAGE_LIMITATION = 'Search Console page addresses are matched to audited pages only when their normalized URLs are identical.';

function declining(context: EngineContext): Draft[] {
  if (!context.comparablePages) return [];
  const rule = { minPreviousClicks: context.thresholds.change_min_clicks, maxRatio: context.thresholds.change_drop_ratio };
  return (context.search?.pages ?? []).filter((row) => row.prev_clicks !== null && row.prev_clicks >= rule.minPreviousClicks
    && row.clicks <= rule.maxRatio * row.prev_clicks).map((row) => {
    const previous = row.prev_clicks ?? 0;
    const lost = previous - row.clicks;
    const priority: Priority = lost >= 100 ? 'high' : lost >= 30 ? 'medium' : 'low';
    const page = auditPageFor(context, row.page_key_hash);
    return {
      type: 'declining_performance', subjectKey: row.page_key_hash ?? row.page, priority,
      priority_basis: `${formatCount(lost)} fewer clicks than the previous period.`,
      subject_kind: 'page', subject_query: null, subject_topic: null, subject_page: row.page, subject_page_key_hash: row.page_key_hash,
      audit_page_id: page?.id ?? null,
      title: `Clicks fell ${formatPercent(1 - row.clicks / previous)} on a page`,
      explanation: `This page had ${formatCount(row.clicks)} clicks, down from ${formatCount(previous)} in the previous period of equal length `
        + `(impressions ${formatCount(row.impressions)}, previously ${formatCount(row.prev_impressions ?? 0)}).`,
      next_action: 'Open the page’s queries to see which ones lost clicks or impressions, then check the page for recent changes or technical issues.',
      limitations: ['Seasonality and changes in demand can explain a decline; this compares two adjacent periods only.',
        SEARCH_CONSOLE_LIMITATIONS.sampled],
      evidence: { clicks: row.clicks, previous_clicks: previous, impressions: row.impressions, previous_impressions: row.prev_impressions,
        position: row.position, previous_position: row.prev_position, threshold_ratio: rule.maxRatio,
        threshold_min_previous_clicks: rule.minPreviousClicks },
      sources: ['search_console'], usesPeriod: true,
    } satisfies Draft;
  });
}

type Competing = { page: string; page_key_hash: string | null; impressions: number; clicks: number; position: number | null };

function competingPages(rows: Competing[]): { total: number; competing: Competing[] } {
  const rule = PAGE_RULES.overlap;
  const total = rows.reduce((sum, row) => sum + row.impressions, 0);
  if (total < rule.minQueryImpressions) return { total, competing: [] };
  return { total, competing: rows.filter((row) => row.impressions >= rule.minPageImpressions && row.impressions / total >= rule.minShare) };
}

/** Whether the split was already there in the previous period: an investigation signal, not proof of a problem. */
function persistence(context: EngineContext, query: string, competing: Competing[]): 'persistent' | 'new' | 'not_comparable' {
  if (!context.comparableQueryPages) return 'not_comparable';
  const before = competingPages(context.previousLandingPages.get(query) ?? []).competing;
  const keys = new Set(before.map((row) => row.page_key_hash ?? row.page));
  return competing.filter((row) => keys.has(row.page_key_hash ?? row.page)).length >= 2 ? 'persistent' : 'new';
}

const PERSISTENCE_TEXT = {
  persistent: 'The same pages already shared this query in the previous period of equal length.',
  new: 'In the previous period of equal length, these pages did not share this query.',
  not_comparable: 'The previous period was not fully collected, so it is unknown whether this split is new.',
} as const;

function overlap(context: EngineContext): Draft[] {
  const rule = PAGE_RULES.overlap;
  const drafts: Draft[] = [];
  for (const [query, rows] of context.landingPages) {
    const { total, competing } = competingPages(rows);
    if (competing.length < 2) continue;
    const seen = persistence(context, query, competing);
    const demand = demandPriority(total);
    // A split that appeared only in the current period may be Google testing pages: one priority step lower.
    const priority: Priority = seen === 'new' && demand.priority !== 'low' ? (demand.priority === 'high' ? 'medium' : 'low') : demand.priority;
    const clickTotal = competing.reduce((sum, row) => sum + row.clicks, 0);
    drafts.push({
      type: 'possible_overlap', subjectKey: query, priority,
      priority_basis: `${demand.basis}${seen === 'new' ? ' Lowered one step: the split is new in this period.' : ''}`, subject_kind: 'query',
      subject_query: query, subject_topic: null, subject_page: competing[0].page, subject_page_key_hash: competing[0].page_key_hash,
      audit_page_id: auditPageFor(context, competing[0].page_key_hash)?.id ?? null,
      title: `Possible cannibalization: ${competing.length} pages share ${quoted(query)}`,
      explanation: `Google showed ${competing.length} different pages for this query, each with at least ${formatPercent(rule.minShare)} of its `
        + `${formatCount(total)} impressions (${formatCount(clickTotal)} clicks between them). ${PERSISTENCE_TEXT[seen]} `
        + 'Several ranking pages are a signal to investigate, not a confirmed problem.',
      next_action: 'Compare the pages: if they answer the same need, decide which should be the main page and make the others clearly distinct or link to it.',
      limitations: ['Several pages for one query is often normal (for example, a category and a product).', SEARCH_CONSOLE_LIMITATIONS.sampled,
        'No page is merged or removed automatically.'],
      evidence: { query_impressions: total, query_clicks: clickTotal, persistence: seen,
        pages: competing.slice(0, 5).map((row) => ({ page: row.page, impressions: row.impressions, clicks: row.clicks,
          share: row.impressions / total, position: row.position })) },
      sources: ['search_console'], usesPeriod: true, usesComparison: seen !== 'not_comparable',
    });
  }
  return drafts;
}

function pageDemand(context: EngineContext): Map<string, { impressions: number; clicks: number; page: string; hash: string }> {
  const demand = new Map<string, { impressions: number; clicks: number; page: string; hash: string }>();
  for (const row of context.search?.pages ?? []) {
    const audited = auditPageFor(context, row.page_key_hash);
    if (audited && row.page_key_hash) demand.set(audited.id, { impressions: row.impressions, clicks: row.clicks, page: row.page, hash: row.page_key_hash });
  }
  return demand;
}

function weakMetadata(context: EngineContext, demand: ReturnType<typeof pageDemand>): Draft[] {
  const drafts: Draft[] = [];
  for (const [pageId, findings] of context.findingsByPage) {
    const metadata = findings.filter((finding) => /^metadata\.(title|description)\./.test(finding.rule_id));
    const page = context.pagesById.get(pageId);
    if (metadata.length === 0 || !page) continue;
    const search = demand.get(pageId);
    const ranked = search ? demandPriority(search.impressions) : null;
    drafts.push({
      type: 'weak_metadata', subjectKey: page.url_key_hash ?? page.id, priority: ranked?.priority ?? 'low',
      priority_basis: ranked?.basis ?? 'No Search Console impressions matched to this page.',
      subject_kind: 'page', subject_query: null, subject_topic: null, subject_page: page.url, subject_page_key_hash: page.url_key_hash,
      audit_page_id: page.id,
      title: `Title or description issues on a page (${metadata.length})`,
      explanation: `The latest audit found: ${metadata.slice(0, 3).map((finding) => finding.title).join('; ')}.`
        + (search ? ` The page had ${formatCount(search.impressions)} Search Console impressions in the period.` : ''),
      next_action: 'Write a unique, specific title and meta description that describe what the page offers.',
      limitations: ['Search engines may show a different title or snippet than the one on the page.'],
      evidence: { findings: metadata.slice(0, 10).map((finding) => ({ id: finding.id, rule_id: finding.rule_id, severity: finding.severity })),
        impressions: search?.impressions ?? null, clicks: search?.clicks ?? null },
      sources: search ? ['website_audit', 'search_console'] : ['website_audit'], usesPeriod: Boolean(search),
    });
  }
  return drafts;
}

function technicalIssues(page: AuditPage, findings: AuditFinding[]): AuditFinding[] {
  const rule = PAGE_RULES.technical;
  return findings.filter((finding) => (rule.severities as readonly string[]).includes(finding.severity)
    && rule.prefixes.some((prefix) => finding.rule_id.startsWith(prefix)));
}

function technicalWithDemand(context: EngineContext, demand: ReturnType<typeof pageDemand>): Draft[] {
  const drafts: Draft[] = [];
  for (const [pageId, search] of demand) {
    const page = context.pagesById.get(pageId);
    if (!page || search.impressions <= 0) continue;
    const issues = technicalIssues(page, context.findingsByPage.get(pageId) ?? []);
    const nonIndexable = page.indexability === 'non_indexable';
    if (issues.length === 0 && !nonIndexable) continue;
    const ranked = demandPriority(search.impressions);
    const priority: Priority = ranked.priority === 'low' ? 'medium' : ranked.priority;
    const problems = [...(nonIndexable ? ['the page was not indexable when audited'] : []), ...issues.slice(0, 3).map((issue) => issue.title)];
    drafts.push({
      type: 'technical_issue_with_demand', subjectKey: search.hash, priority,
      priority_basis: `${ranked.basis} Technical issues on pages people already find are raised to at least medium.`,
      subject_kind: 'page', subject_query: null, subject_topic: null, subject_page: search.page, subject_page_key_hash: search.hash,
      audit_page_id: page.id,
      title: 'Technical issue on a page with search impressions',
      explanation: `This page had ${formatCount(search.impressions)} impressions and ${formatCount(search.clicks)} clicks, and the latest audit `
        + `found: ${problems.join('; ')}.`,
      next_action: 'Fix the audit findings for this page first; confirm the page returns 200, is indexable and has the intended canonical.',
      limitations: ['The audit reflects the page when it was crawled; it may have changed since.', PAGE_LIMITATION],
      evidence: { impressions: search.impressions, clicks: search.clicks, indexability: page.indexability, http_status: page.http_status,
        findings: issues.slice(0, 10).map((issue) => ({ id: issue.id, rule_id: issue.rule_id, severity: issue.severity })) },
      sources: ['search_console', 'website_audit'], usesPeriod: true,
    });
  }
  return drafts;
}

function topicCoverage(context: EngineContext): Draft[] {
  const offerings = context.inputs.business?.productsServices ?? [];
  const pages = context.inputs.audit.pages.filter((page) => page.fetch_status === 'fetched');
  if (offerings.length === 0 || pages.length === 0) return [];
  const covered = stemSet(...pages.flatMap((page) => [page.title, page.meta_description, ...h1Of(page)]));
  const queryStems = stemSet(...(context.search?.queries ?? []).map((row) => row.query));
  // A site Google has not shown yet has no demand to rank by: naming the offerings comes first (seo-v3).
  const unseen = context.search?.current.impressions === 0;
  return offerings.filter((offering) => {
    const wanted = significantStems(offering);
    return wanted.length > 0 && !wanted.every((item) => covered.has(item));
  }).slice(0, 20).map((offering) => {
    const searched = significantStems(offering).every((item) => queryStems.has(item));
    const closest = pageCoverage(pages, offering);
    const missing = closest.missing.map(quoted).join(', ');
    return {
      type: 'topic_coverage', subjectKey: offering.toLowerCase(), priority: searched || unseen ? 'medium' : 'low',
      priority_basis: searched ? 'The offering’s words also appear in Search Console queries for the site.'
        : unseen ? 'Listed in the business context. The site has no search impressions yet, so naming its offerings clearly comes first.'
        : 'Listed in the business context only.',
      subject_kind: 'topic', subject_query: null, subject_topic: offering, subject_page: closest.page?.url ?? null,
      subject_page_key_hash: closest.page?.url_key_hash ?? null, audit_page_id: closest.page?.id ?? null,
      title: `No page title or main heading covers ${quoted(offering)}`,
      explanation: `The business context lists ${quoted(offering)}, but no audited page mentions it in its title, meta description or main heading `
        + `(${pages.length} pages checked).${closest.page ? ` The closest page is ${quoted(closest.page.title ?? 'Untitled page')}; it does not name ${missing}.` : ''}`,
      next_action: closest.page
        ? `If the closest page covers this offering, name ${missing} in its title and main heading. Otherwise create a page about ${quoted(offering)} and link to it.`
        : `If this offering matters, create a page about ${quoted(offering)}, name it in the title and main heading, and link to it from the homepage.`,
      limitations: ['Only titles, meta descriptions and H1 headings were checked; page body text is not stored.',
        'The audit covers the crawled pages only, not the whole site.'],
      evidence: { offering, pages_checked: pages.length, in_search_queries: searched, closest_page: closest.page?.title ?? null, missing_words: closest.missing },
      sources: searched ? ['business_context', 'website_audit', 'search_console'] : ['business_context', 'website_audit'],
      usesPeriod: searched,
    } satisfies Draft;
  });
}

export function pageRules(context: EngineContext): Draft[] {
  const demand = pageDemand(context);
  return [...declining(context), ...overlap(context), ...weakMetadata(context, demand), ...technicalWithDemand(context, demand),
    ...topicCoverage(context)];
}
