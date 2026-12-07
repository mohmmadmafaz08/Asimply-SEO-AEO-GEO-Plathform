// Content gap rule (seo-v2). Observed demand: Search Console impressions for a query (measured, never "search volume").
// Inferred opportunity: no audited page names the query's words in its title, meta description or main heading. When the
// words appear only in subheadings the suggestion is to expand that section; when they appear nowhere, a dedicated page.
// Only titles, descriptions and headings are compared (page bodies are not stored).
import { auditPageFor, type EngineContext, fetchedPages, h1Of, isBrandQuery, subheadingsOf } from './context.ts';
import type { AuditPage } from './inputs.ts';
import { demandPriority, type Draft, formatCount, formatPosition, type Priority, quoted, SEARCH_CONSOLE_LIMITATIONS } from './recommendation.ts';
import { significantStems, stemSet } from './text.ts';

export type GapCoverage = 'subheading_only' | 'none';

const covers = (stems: Set<string>, wanted: string[]) => wanted.every((item) => stems.has(item));

/** The pages whose subheadings carry every query word (when none carries them in title, description or H1). */
export function gapCoverage(pages: AuditPage[], wanted: string[]): { coverage: GapCoverage | null; partial: AuditPage[] } {
  if (pages.some((page) => covers(stemSet(page.title, page.meta_description, ...h1Of(page)), wanted))) return { coverage: null, partial: [] };
  const partial = pages.filter((page) => covers(stemSet(...subheadingsOf(page)), wanted))
    .sort((a, b) => (a.depth ?? 99) - (b.depth ?? 99) || a.url.localeCompare(b.url));
  return { coverage: partial.length > 0 ? 'subheading_only' : 'none', partial };
}

function offeringMatch(context: EngineContext, wanted: string[]): string | null {
  const queryStems = new Set(wanted);
  return (context.inputs.business?.productsServices ?? []).find((offering) => {
    const stems = significantStems(offering);
    return stems.length > 0 && stems.every((item) => queryStems.has(item));
  }) ?? null;
}

export function contentGapRules(context: EngineContext): Draft[] {
  const pages = fetchedPages(context);
  if (pages.length === 0) return [];
  const min = context.thresholds.min_query_impressions;
  const drafts: Draft[] = [];
  for (const row of context.search?.queries ?? []) {
    if (row.impressions < min || isBrandQuery(context, row.query)) continue;
    const wanted = significantStems(row.query);
    if (wanted.length === 0) continue;
    const { coverage, partial } = gapCoverage(pages, wanted);
    if (!coverage) continue;
    const landing = context.landingPages.get(row.query)?.[0] ?? null;
    const offering = offeringMatch(context, wanted);
    const demand = demandPriority(row.impressions);
    // A gap on a listed offering is raised to at least medium: the business context says it matters.
    const priority: Priority = offering && demand.priority === 'low' ? 'medium' : demand.priority;
    const expand = coverage === 'subheading_only';
    drafts.push({
      type: 'content_gap', subjectKey: row.query, priority,
      priority_basis: `${demand.basis}${offering && demand.priority === 'low' ? ' Raised to medium: it matches a listed offering.' : ''}`,
      subject_kind: 'query', subject_query: row.query, subject_topic: offering, subject_page: expand ? partial[0].url : landing?.page ?? null,
      subject_page_key_hash: expand ? partial[0].url_key_hash : landing?.page_key_hash ?? null,
      audit_page_id: expand ? partial[0].id : auditPageFor(context, landing?.page_key_hash ?? null)?.id ?? null,
      title: expand ? `Expand coverage of ${quoted(row.query)}` : `No page focuses on ${quoted(row.query)}`,
      explanation: `Observed demand: Google showed the site ${formatCount(row.impressions)} times for this query`
        + `${row.position === null ? '' : ` (average position ${formatPosition(row.position)})`}. Inferred gap: none of the ${pages.length} audited pages `
        + 'names its words in a title, meta description or main heading'
        + (expand ? `; they appear only in subheadings of ${partial.length} page${partial.length === 1 ? '' : 's'}.` : '.'),
      next_action: expand
        ? 'If the topic fits your offering, expand that section into a fuller answer, or give it a page of its own and link to it.'
        : 'If the topic fits your offering, consider a dedicated page with the topic in its title and main heading, linked from related pages.',
      limitations: [SEARCH_CONSOLE_LIMITATIONS.impressions, 'Only titles, meta descriptions and headings of audited pages were compared; body text is not stored.',
        'Whether to create content is a business decision; the gap is inferred from wording, not from search volume.'],
      evidence: { query_impressions: row.impressions, clicks: row.clicks, position: row.position, coverage, pages_checked: pages.length,
        demand_basis: 'Search Console impressions (observed)', matching_subheading_pages: partial.slice(0, 3).map((page) => page.title ?? 'Untitled page'),
        business_offering: offering, threshold_min_impressions: min },
      sources: offering ? ['search_console', 'website_audit', 'business_context'] : ['search_console', 'website_audit'],
      usesPeriod: true, effort: expand ? 'medium' : 'high',
    });
  }
  return drafts;
}
