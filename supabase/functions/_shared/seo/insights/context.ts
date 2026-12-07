// What every rule needs, computed once: audit pages by URL key, findings by page, the main landing page of each
// query, the intent context and the intent of each query.
import type { AuditFinding, AuditPage, EngineInputs, Inspection, SearchInputs } from './inputs.ts';
import { classifyIntent, type IntentContext, type IntentResult } from './intent.ts';
import { brandFromDomain } from './text.ts';
import { effectiveThresholds, type Thresholds } from './thresholds.ts';

export type QueryPage = SearchInputs['query_pages'][number];

export type EngineContext = {
  inputs: EngineInputs;
  search: SearchInputs | null;
  thresholds: Thresholds;
  pagesByHash: Map<string, AuditPage>;
  pagesById: Map<string, AuditPage>;
  findingsByPage: Map<string, AuditFinding[]>;
  /** Query → its landing pages from the query+page dimension, most impressions first. */
  landingPages: Map<string, QueryPage[]>;
  /** The same for the previous period (empty when it was not collected). */
  previousLandingPages: Map<string, QueryPage[]>;
  intentContext: IntentContext;
  intents: Map<string, IntentResult>;
  /** The page-level coverage of both periods is complete (needed for page comparisons). */
  comparablePages: boolean;
  /** The query-level coverage of both periods is complete (needed for query comparisons). */
  comparableQueries: boolean;
  /** The query+page coverage of the previous period is complete (cannibalization persistence). */
  comparableQueryPages: boolean;
  /** Audited page id → ids of audited pages linking to it (latest crawl). */
  inlinks: Map<string, Set<string>>;
  /** Page key (hex) → Google's stored URL Inspection result. */
  inspections: Map<string, Inspection>;
};

function complete(coverage: { days_in_range: number; days_fetched: number; days_truncated: number } | null): boolean {
  return Boolean(coverage && coverage.days_in_range > 0 && coverage.days_fetched === coverage.days_in_range && coverage.days_truncated === 0);
}

export function buildContext(inputs: EngineInputs): EngineContext {
  const pagesByHash = new Map<string, AuditPage>();
  const pagesById = new Map<string, AuditPage>();
  for (const page of inputs.audit.pages) {
    pagesById.set(page.id, page);
    if (page.url_key_hash && !pagesByHash.has(page.url_key_hash)) pagesByHash.set(page.url_key_hash, page);
  }
  const findingsByPage = new Map<string, AuditFinding[]>();
  for (const finding of inputs.audit.findings) {
    const list = findingsByPage.get(finding.page_id) ?? [];
    list.push(finding);
    findingsByPage.set(finding.page_id, list);
  }

  const landingPages = groupByQuery(inputs.search?.query_pages ?? []);
  const previousLandingPages = groupByQuery(inputs.search?.query_pages_previous ?? []);
  const inlinks = new Map<string, Set<string>>();
  for (const link of inputs.audit.links) {
    const set = inlinks.get(link.to) ?? new Set<string>();
    set.add(link.from);
    inlinks.set(link.to, set);
  }
  const inspections = new Map(inputs.audit.inspections.map((item) => [item.page_key, item]));

  const brand = brandFromDomain(inputs.projectDomain);
  const intentContext: IntentContext = {
    brandTerms: [...new Set([brand, inputs.projectName].filter((term) => term.trim().length >= 3))],
    offeringTerms: inputs.business?.productsServices ?? [],
    locations: inputs.business?.targetLocations ?? [],
  };
  const intents = new Map<string, IntentResult>();
  const keywords = [...(inputs.search?.queries.map((row) => row.query) ?? []), ...(inputs.search?.queries_lost.map((row) => row.query) ?? []),
    ...inputs.savedKeywords];
  for (const keyword of keywords) {
    if (intents.has(keyword)) continue;
    const landing = landingPages.get(keyword)?.[0]?.page;
    intents.set(keyword, classifyIntent(keyword, intentContext, landing ? pathOf(landing) : null));
  }

  const coverage = inputs.search?.coverage;
  return {
    inputs, search: inputs.search, thresholds: effectiveThresholds(inputs.thresholdOverrides), pagesByHash, pagesById, findingsByPage,
    landingPages, previousLandingPages, intentContext, intents, inlinks, inspections,
    comparablePages: Boolean(coverage && complete(coverage.page) && complete(coverage.page_previous)),
    comparableQueries: Boolean(coverage && complete(coverage.query) && complete(coverage.query_previous)),
    comparableQueryPages: Boolean(coverage && complete(coverage.query_page) && complete(coverage.query_page_previous)),
  };
}

function groupByQuery(rows: QueryPage[]): Map<string, QueryPage[]> {
  const grouped = new Map<string, QueryPage[]>();
  for (const row of rows) {
    const list = grouped.get(row.query) ?? [];
    list.push(row);
    grouped.set(row.query, list);
  }
  for (const list of grouped.values()) list.sort((a, b) => b.impressions - a.impressions || a.page.localeCompare(b.page));
  return grouped;
}

function pathOf(url: string): string | null {
  try {
    return new URL(url).pathname;
  } catch {
    return null;
  }
}

export function auditPageFor(context: EngineContext, pageKeyHash: string | null): AuditPage | null {
  return pageKeyHash ? context.pagesByHash.get(pageKeyHash) ?? null : null;
}

const contentHeading = (heading: AuditPage['headings'][number]) => heading.landmark !== 'nav' && heading.landmark !== 'footer';

export function h1Of(page: AuditPage): string[] {
  return page.headings.filter((heading) => heading.level === 1 && contentHeading(heading)).map((heading) => heading.text);
}

/** H2 and H3 headings outside navigation and footer. */
export function subheadingsOf(page: AuditPage): string[] {
  return page.headings.filter((heading) => (heading.level === 2 || heading.level === 3) && contentHeading(heading))
    .map((heading) => heading.text);
}

/** Pages fetched in the latest audit (the only ones whose titles and headings are known). */
export function fetchedPages(context: EngineContext): AuditPage[] {
  return context.inputs.audit.pages.filter((page) => page.fetch_status === 'fetched');
}

export function isBrandQuery(context: EngineContext, query: string): boolean {
  return context.intents.get(query)?.signals.some((signal) => signal.kind === 'brand') ?? false;
}
