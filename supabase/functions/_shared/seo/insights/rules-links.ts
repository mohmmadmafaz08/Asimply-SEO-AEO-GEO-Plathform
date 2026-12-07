// Internal linking rule (seo-v2). Uses only the latest crawl's stored links between audited pages; it never fetches.
// Target: an audited page with search demand outside the top three positions (where it is shown but not leading).
// Suggested sources: audited, indexable pages that do not link to it yet and whose title or headings share the words of
// the target's main queries. Relevance is shared wording, stated as such.
import { type EngineContext, fetchedPages, h1Of, isBrandQuery, subheadingsOf } from './context.ts';
import type { AuditPage } from './inputs.ts';
import { demandPriority, type Draft, formatCount, formatPosition, quoted, SEARCH_CONSOLE_LIMITATIONS } from './recommendation.ts';
import { significantStems, stemSet } from './text.ts';

export const LINK_RULES = { minPosition: 3, maxTargets: 50, maxSources: 3, topQueries: 3 } as const;

type Suggestion = { page: AuditPage; shared: string[] };

function targetQueries(context: EngineContext, hash: string): string[] {
  const rows: { query: string; impressions: number }[] = [];
  for (const [query, list] of context.landingPages) {
    const match = list.find((row) => row.page_key_hash === hash);
    if (match && !isBrandQuery(context, query)) rows.push({ query, impressions: match.impressions });
  }
  return rows.sort((a, b) => b.impressions - a.impressions || a.query.localeCompare(b.query)).slice(0, LINK_RULES.topQueries).map((row) => row.query);
}

/** Pages that share at least two of the target's query words (one when the queries have a single word). */
export function linkSources(context: EngineContext, target: AuditPage, wanted: Set<string>): Suggestion[] {
  const linking = context.inlinks.get(target.id) ?? new Set<string>();
  const needed = Math.min(2, wanted.size);
  return fetchedPages(context).filter((page) => page.id !== target.id && !linking.has(page.id) && page.indexability !== 'non_indexable')
    .map((page) => {
      const stems = stemSet(page.title, ...h1Of(page), ...subheadingsOf(page));
      return { page, shared: [...wanted].filter((item) => stems.has(item)).sort() };
    })
    .filter((item) => item.shared.length >= needed && needed > 0)
    .sort((a, b) => b.shared.length - a.shared.length || (a.page.depth ?? 99) - (b.page.depth ?? 99) || a.page.url.localeCompare(b.page.url))
    .slice(0, LINK_RULES.maxSources);
}

export function internalLinkRules(context: EngineContext): Draft[] {
  if (context.inputs.audit.pages.length < 2) return [];
  const { striking_min_impressions: minImpressions, striking_max_position: maxPosition } = context.thresholds;
  const targets = (context.search?.pages ?? []).filter((row) => row.page_key_hash && row.position !== null
    && row.position > LINK_RULES.minPosition && row.position <= maxPosition && row.impressions >= minImpressions)
    .slice(0, LINK_RULES.maxTargets);
  const drafts: Draft[] = [];
  for (const row of targets) {
    const target = context.pagesByHash.get(row.page_key_hash ?? '');
    if (!target || target.fetch_status !== 'fetched' || target.indexability === 'non_indexable') continue;
    const queries = targetQueries(context, row.page_key_hash ?? '');
    const wanted = new Set(queries.flatMap((query) => significantStems(query)));
    const sources = linkSources(context, target, wanted);
    if (queries.length === 0 || sources.length === 0) continue;
    const inlinks = context.inlinks.get(target.id)?.size ?? 0;
    const demand = demandPriority(row.impressions);
    drafts.push({
      type: 'internal_link', subjectKey: row.page_key_hash ?? target.id, priority: demand.priority, priority_basis: demand.basis,
      subject_kind: 'page', subject_query: queries[0], subject_topic: null, subject_page: row.page, subject_page_key_hash: row.page_key_hash,
      audit_page_id: target.id,
      title: `Link to the page for ${quoted(queries[0])} from ${sources.length} related page${sources.length === 1 ? '' : 's'}`,
      explanation: `This page had ${formatCount(row.impressions)} impressions at an average position of ${formatPosition(row.position ?? 0)} for queries such as `
        + `${queries.map(quoted).join(', ')}. ${sources.length} audited page${sources.length === 1 ? ' shares' : 's share'} those words in `
        + `${sources.length === 1 ? 'its' : 'their'} title or headings but do${sources.length === 1 ? 'es' : ''} not link to it; `
        + `${inlinks} audited page${inlinks === 1 ? '' : 's'} link${inlinks === 1 ? 's' : ''} to it now.`,
      next_action: `Add a contextual link from the suggested pages, with anchor text that describes the topic (for example ${quoted(queries[0])}).`,
      limitations: ['Only pages and links from the latest Website Audit are considered; navigation and footer links count as links.',
        'Relevance is shared wording in titles and headings, not a reading of the content.', SEARCH_CONSOLE_LIMITATIONS.position],
      evidence: { impressions: row.impressions, clicks: row.clicks, position: row.position, inlinks_from_audited_pages: inlinks,
        top_queries: queries, suggested_anchor: queries[0],
        suggested_sources: sources.map((item) => ({ page: item.page.url, title: item.page.title ?? 'Untitled page', shared_terms: item.shared })) },
      sources: ['search_console', 'website_audit', 'site_links'], usesPeriod: true,
    });
  }
  return drafts;
}
