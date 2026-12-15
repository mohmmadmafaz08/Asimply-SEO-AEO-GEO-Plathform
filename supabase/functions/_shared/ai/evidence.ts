// Turns the masked project evidence into referenced, sanitized items. Each item has a server-issued reference (the only
// references a model answer may cite), a type, an observation date and a deep link the app can open. Limitations are
// computed here from what is missing, never by the model.
import type { RawEvidence } from './evidence-schema.ts';
import { cleanInput } from './sanitize.ts';

export type EvidenceType = 'site' | 'business' | 'audit' | 'page' | 'finding' | 'search_totals' | 'query' | 'search_page' |
  'recommendation' | 'inspection' | 'candidate' | 'performance_event' | 'event_contributor' | 'website_change' | 'search_update' | 'update_impact'
  | 'update_contributor' | 'investigation' | 'recovery_item' | 'competitor_comparison' | 'competitor_site' | 'competitor_topic' | 'competitor_opportunity' | 'competitor_change';

export type EvidenceLink =
  | { kind: 'seo_page'; key: string }
  | { kind: 'seo_query'; key: string }
  | { kind: 'seo_rec'; id: string }
  | { kind: 'seo_event'; id: string }
  | { kind: 'seo_update'; id: string }
  | { kind: 'audit_finding'; runId: string; id: string }
  | { kind: 'audit'; runId: string }
  | { kind: 'seo_performance' }
  | { kind: 'competitors'; view: 'comparison' | 'opportunities' | 'changes' }
  | { kind: 'business_context' }
  | { kind: 'none' };

export type EvidenceValue = string | number | boolean | null | string[];
export type EvidenceItem = { ref: string; type: EvidenceType; label: string; asOf: string | null; link: EvidenceLink;
  data: Record<string, EvidenceValue> };

export type PageFacts = { key: string; ref: string; url: string; title: string | null; description: string | null; h1: string | null };

export type Evidence = {
  items: EvidenceItem[];
  byRef: Map<string, EvidenceItem>;
  pages: Map<string, PageFacts>;
  observedQueries: Set<string>;
  /** Every number that appears in the evidence (normalized), for the unsupported-figure check. */
  numbers: Set<string>;
  limitations: string[];
  asOf: string | null;
  hasSearchData: boolean;
  /** Third-party wording (competitor pages), kept to recognise copying and claims about the named businesses. */
  external?: { names: string[]; slogans: string[]; texts: string[] };
};

function uniqueRef(prefix: string, id: string, used: Set<string>): string {
  for (let length = 6; length <= 16; length += 2) {
    const ref = `${prefix}-${id.replace(/-/g, '').slice(0, length)}`;
    if (!used.has(ref)) {
      used.add(ref);
      return ref;
    }
  }
  const ref = `${prefix}-${id.replace(/-/g, '')}`;
  used.add(ref);
  return ref;
}

function latest(dates: (string | null | undefined)[]): string | null {
  return dates.filter((date): date is string => Boolean(date)).sort().at(-1) ?? null;
}

export function collectNumbers(value: EvidenceValue, into: Set<string>) {
  const texts = Array.isArray(value) ? value : [value];
  for (const item of texts) {
    if (typeof item === 'number') into.add(String(Number(item.toFixed(2))));
    else if (typeof item === 'string') for (const match of item.match(/\d+(?:\.\d+)?/g) ?? []) into.add(String(Number(match)));
  }
}

export function buildEvidence(raw: RawEvidence): Evidence {
  const used = new Set<string>();
  const items: EvidenceItem[] = [];
  const pages = new Map<string, PageFacts>();
  const add = (item: EvidenceItem) => items.push(item);
  const t = cleanInput;

  add({ ref: 'S1', type: 'site', label: `Website ${t(raw.project.domain, 200)}`, asOf: raw.project.verified_at, link: { kind: 'none' },
    data: { name: t(raw.project.name, 120), domain: t(raw.project.domain, 200), ownership_verified: raw.project.verified } });
  if (raw.business) {
    add({ ref: 'B1', type: 'business', label: 'Business context', asOf: raw.business.updated_at, link: { kind: 'business_context' },
      data: { industry: t(raw.business.industry, 160), products_services: (raw.business.products ?? []).map((v) => t(v, 120)).filter(Boolean),
        target_locations: (raw.business.locations ?? []).map((v) => t(v, 80)).filter(Boolean), target_audience: t(raw.business.audience, 400) } });
  }
  if (raw.audit) {
    add({ ref: 'A1', type: 'audit', label: `Website Audit (${raw.audit.scope === 'site' ? 'full site' : 'homepage only'})`, asOf: raw.audit.finished_at,
      link: { kind: 'audit', runId: raw.audit.run_id }, data: { scope: raw.audit.scope, pages_analysed: raw.audit.pages_total,
        pages_failed: raw.audit.pages_failed, partial: raw.audit.partial ?? false } });
  }
  const pageRefById = new Map<string, string>();
  for (const page of raw.pages) {
    const ref = uniqueRef('P', page.key ?? page.id, used);
    pageRefById.set(page.id, ref);
    const h1 = page.headings.find((heading) => heading.level === 1)?.text ?? null;
    const url = t(page.url, 300);
    if (page.key) pages.set(page.key, { key: page.key, ref, url, title: page.title, description: page.description, h1 });
    add({ ref, type: 'page', label: `Page ${url}`, asOf: raw.audit?.finished_at ?? null, link: page.key ? { kind: 'seo_page', key: page.key } : { kind: 'none' },
      data: { url, title: t(page.title, 200), meta_description: t(page.description, 320), h1: t(h1, 160),
        headings: page.headings.map((heading) => `H${heading.level}: ${t(heading.text, 120)}`), indexability: page.indexability,
        http_status: page.http_status, word_count: page.word_count, internal_links_to_page: page.inlinks, click_depth: page.depth } });
  }
  for (const finding of raw.findings) {
    const ref = uniqueRef('F', finding.id, used);
    add({ ref, type: 'finding', label: `${t(finding.title, 160)} (${finding.severity})${finding.page ? ` on ${t(finding.page, 200)}` : ''}`,
      asOf: raw.audit?.finished_at ?? null, link: raw.audit ? { kind: 'audit_finding', runId: raw.audit.run_id, id: finding.id } : { kind: 'none' },
      data: { rule: finding.rule_id, severity: finding.severity, category: finding.category, title: t(finding.title, 200),
        page: finding.page_id ? pageRefById.get(finding.page_id) ?? t(finding.page, 200) : 'site-wide', attribution: finding.attribution } });
  }
  const search = raw.search;
  const hasSearchData = Boolean(search?.current && search.current.days > 0);
  if (search?.current && hasSearchData) {
    add({ ref: 'T1', type: 'search_totals', label: 'Google Search Console totals (web, last 28 final days)', asOf: search.last_day,
      link: { kind: 'seo_performance' }, data: { period: search.current_start && search.last_day ? `${search.current_start} to ${search.last_day}` : null,
        days_collected: search.current.days, clicks: search.current.clicks, impressions: search.current.impressions, average_position: search.current.position,
        previous_period_days_collected: search.previous?.days ?? 0, previous_clicks: search.previous?.clicks ?? null,
        previous_impressions: search.previous?.impressions ?? null } });
  }
  const observedQueries = new Set<string>();
  for (const query of raw.queries) {
    const text = t(query.query, 150);
    observedQueries.add(text.toLowerCase());
    add({ ref: uniqueRef('Q', query.key, used), type: 'query', label: `Search query "${text}"`, asOf: search?.last_day ?? null,
      link: { kind: 'seo_query', key: query.key }, data: { query: text, clicks: query.clicks, impressions: query.impressions,
        average_position: query.position, previous_period_impressions: query.previous_impressions } });
  }
  for (const page of raw.search_pages) {
    add({ ref: uniqueRef('G', page.key, used), type: 'search_page', label: `Search Console page ${t(page.url, 200)}`, asOf: search?.last_day ?? null,
      link: { kind: 'seo_page', key: page.key }, data: { url: t(page.url, 300), clicks: page.clicks, impressions: page.impressions, average_position: page.position } });
  }
  for (const rec of raw.recommendations) {
    add({ ref: uniqueRef('R', rec.id, used), type: 'recommendation', label: `Opportunity: ${t(rec.title, 160)}`, asOf: rec.last_detected_at,
      link: { kind: 'seo_rec', id: rec.id }, data: { type: rec.type, priority: rec.priority, title: t(rec.title, 200), explanation: t(rec.explanation, 500),
        next_action: t(rec.next_action, 300), page: rec.page_key ? pages.get(rec.page_key)?.ref ?? t(rec.page, 200) : t(rec.page, 200),
        query: t(rec.query, 150), topic: t(rec.topic, 150) } });
  }
  for (const inspection of raw.inspections) {
    add({ ref: uniqueRef('I', inspection.key, used), type: 'inspection', label: `Google URL Inspection of ${t(inspection.url, 200)}`,
      asOf: inspection.inspected_at, link: { kind: 'seo_page', key: inspection.key }, data: { url: t(inspection.url, 300), verdict: inspection.verdict,
        coverage_state: t(inspection.coverage_state, 120), indexing_state: inspection.indexing_state, canonical_match: inspection.canonical_match ?? null } });
  }
  raw.candidates.forEach((candidate, index) => {
    add({ ref: `C${index + 1}`, type: 'candidate', label: `Phrase used on the site: "${t(candidate.phrase, 100)}"`, asOf: raw.audit?.finished_at ?? null,
      link: { kind: 'none' }, data: { phrase: t(candidate.phrase, 150), relevance: candidate.relevance, pages_using_it: candidate.pages } });
    used.add(`C${index + 1}`);
  });

  const numbers = new Set<string>();
  for (const item of items) for (const value of Object.values(item.data)) collectNumbers(value, numbers);
  return { items, byRef: new Map(items.map((item) => [item.ref, item])), pages, observedQueries, numbers,
    limitations: limitationsOf(raw, hasSearchData), hasSearchData,
    asOf: latest([raw.audit?.finished_at, search?.last_sync_at, raw.business?.updated_at, raw.insights?.generated_at,
      ...raw.inspections.map((inspection) => inspection.inspected_at)]) };
}

function limitationsOf(raw: RawEvidence, hasSearchData: boolean): string[] {
  const out: string[] = [];
  if (!raw.audit) out.push('No Website Audit has completed, so page content and technical checks are not available.');
  else if (raw.audit.scope !== 'site') out.push('Only the homepage was analysed; other pages were not checked.');
  if (raw.audit) out.push('Page body text is not stored: content advice is based on titles, descriptions and headings only.');
  if (raw.search && raw.search.status !== 'active' && hasSearchData) {
    out.push('Google Search Console is not actively connected: the search data shown is retained from the last synchronization and may be out of date.');
  }
  if (!raw.search || (!hasSearchData && raw.search.status === 'disconnected')) out.push('Google Search Console is not connected, so search visibility is not measured.');
  else if (!hasSearchData) out.push('No final Search Console day has been collected yet, so search visibility is not measured.');
  else {
    if (!raw.search.current?.impressions) out.push('Google Search Console reports no impressions in the last 28 days, so there is no search demand data to analyse.');
    if (!raw.search.previous?.days) out.push('No previous period was collected, so changes over time cannot be measured.');
    if (raw.queries.length === 0) out.push('Google lists no search queries for this period.');
  }
  if (!raw.business) out.push('No business context was provided, so business relevance cannot be assessed.');
  out.push('No keyword volume, keyword difficulty or competitor data is available to Asimply.');
  return out;
}

/** The evidence block sent to the model: references, types, labels, dates and sanitized values only. */
export function evidenceForPrompt(evidence: Evidence): string {
  return JSON.stringify(evidence.items.map((item) => ({ ref: item.ref, type: item.type, as_of: item.asOf, ...item.data })));
}

export async function sha256(text: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
}

export const toHex = (bytes: Uint8Array) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');

/** Changes whenever any evidence value changes (used to mark stored generations stale). */
export function evidenceDigest(evidence: Evidence): Promise<Uint8Array> {
  return sha256(evidenceForPrompt(evidence));
}
