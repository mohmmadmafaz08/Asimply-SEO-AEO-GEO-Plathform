// What every rule needs, computed once: audit pages by URL key, findings by page, the main landing page of each
// query, the intent context and the intent of each query.
import type { AuditFinding, AuditPage, EngineInputs, SearchInputs } from './inputs.ts';
import { classifyIntent, type IntentContext, type IntentResult } from './intent.ts';
import { brandFromDomain } from './text.ts';

export type QueryPage = SearchInputs['query_pages'][number];

export type EngineContext = {
  inputs: EngineInputs;
  search: SearchInputs | null;
  pagesByHash: Map<string, AuditPage>;
  pagesById: Map<string, AuditPage>;
  findingsByPage: Map<string, AuditFinding[]>;
  /** Query → its landing pages from the query+page dimension, most impressions first. */
  landingPages: Map<string, QueryPage[]>;
  intentContext: IntentContext;
  intents: Map<string, IntentResult>;
  /** The page-level and query-level coverage of both periods is complete (needed for period comparisons). */
  comparablePages: boolean;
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

  const landingPages = new Map<string, QueryPage[]>();
  for (const row of inputs.search?.query_pages ?? []) {
    const list = landingPages.get(row.query) ?? [];
    list.push(row);
    landingPages.set(row.query, list);
  }
  for (const list of landingPages.values()) list.sort((a, b) => b.impressions - a.impressions || a.page.localeCompare(b.page));

  const brand = brandFromDomain(inputs.projectDomain);
  const intentContext: IntentContext = {
    brandTerms: [...new Set([brand, inputs.projectName].filter((term) => term.trim().length >= 3))],
    offeringTerms: inputs.business?.productsServices ?? [],
    locations: inputs.business?.targetLocations ?? [],
  };
  const intents = new Map<string, IntentResult>();
  const keywords = [...(inputs.search?.queries.map((row) => row.query) ?? []), ...inputs.savedKeywords];
  for (const keyword of keywords) {
    if (intents.has(keyword)) continue;
    const landing = landingPages.get(keyword)?.[0]?.page;
    intents.set(keyword, classifyIntent(keyword, intentContext, landing ? pathOf(landing) : null));
  }

  const coverage = inputs.search?.coverage;
  return {
    inputs, search: inputs.search, pagesByHash, pagesById, findingsByPage, landingPages, intentContext, intents,
    comparablePages: Boolean(coverage && complete(coverage.page) && complete(coverage.page_previous)),
  };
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

export function h1Of(page: AuditPage): string[] {
  return page.headings.filter((heading) => heading.level === 1 && heading.landmark !== 'nav' && heading.landmark !== 'footer')
    .map((heading) => heading.text);
}
