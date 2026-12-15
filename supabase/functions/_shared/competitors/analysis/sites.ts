// Inspected pages of each website in one shape. The project's own site uses the same small sample as a competitor for
// every side-by-side figure; pages of the latest Website Audit are added only to avoid calling something missing that
// the audit has seen.
import { normalizeUrl } from '../../crawl/url-normalize.ts';
import { maskUrl } from '../display.ts';
import { pageKind } from '../page-kind.ts';
import type { CompetitorPage, CompetitorSnapshot } from '../snapshot.ts';
import type { AnalysisInputs, AuditPageInput, OwnCoverage, Site, SitePage } from './types.ts';
import { brandTerms } from './words.ts';

/** An audit older than this no longer proves what the site has today. */
export const AUDIT_MAX_AGE_DAYS = 60;

const key = (url: string) => {
  const result = normalizeUrl(url);
  return result.ok ? result.normalizedUrl : url;
};

const fromSample = (page: CompetitorPage, pageKey: string | null): SitePage => ({
  url: page.url_display, kind: page.kind, title: page.title, description: page.description, h1: page.h1, lead: page.lead,
  headings: page.headings.filter((heading) => heading.level > 1).map((heading) => heading.text), questions: page.questions.map((item) => item.question),
  types: page.structured_data_types, places: page.places, words: page.word_count, pageKey, source: 'sample',
});

function fromAudit(page: AuditPageInput): SitePage {
  const headings = page.headings.filter((heading) => heading.landmark !== 'nav' && heading.landmark !== 'footer');
  const texts = headings.filter((heading) => heading.level > 1).map((heading) => heading.text);
  return { url: maskUrl(page.url), kind: pageKind(page.url), title: page.title, description: page.meta_description,
    h1: headings.find((heading) => heading.level === 1)?.text ?? null, lead: null, headings: texts.slice(0, 60),
    questions: headings.map((heading) => heading.text).filter((text) => text.endsWith('?')), types: [], places: [], words: null,
    pageKey: page.url_key_hash, source: 'audit' };
}

export const inspected = (snapshot: CompetitorSnapshot | null) => (snapshot?.pages ?? []).filter((page) => page.outcome === 'ok');

const names = (snapshot: CompetitorSnapshot | null) => [...new Set(inspected(snapshot).flatMap((page) => page.business.names))].slice(0, 5);

function auditFresh(audit: AnalysisInputs['audit'], now: number): boolean {
  return Boolean(audit?.finishedAt && now - Date.parse(audit.finishedAt) <= AUDIT_MAX_AGE_DAYS * 86_400_000);
}

export function buildSites(inputs: AnalysisInputs, now: number): { own: Site; competitors: Site[]; coverage: OwnCoverage } {
  const auditPages = auditFresh(inputs.audit, now) ? (inputs.audit?.pages ?? []).filter((page) => page.fetch_status === 'fetched') : [];
  const auditByUrl = new Map(auditPages.map((page) => [key(page.url), page]));
  const sample = inspected(inputs.own.snapshot);
  const sampled = new Set(sample.map((page) => key(page.url)));
  const own: Site = {
    id: 'own', domain: inputs.project.domain, name: inputs.project.name, own: true, relevance: 'unknown',
    brands: brandTerms(inputs.project.domain, [inputs.project.name, ...names(inputs.own.snapshot)]), snapshot: inputs.own.snapshot,
    pages: [...sample.map((page) => fromSample(page, auditByUrl.get(key(page.url))?.url_key_hash ?? null)),
      ...auditPages.filter((page) => !sampled.has(key(page.url))).map(fromAudit)],
  };
  const competitors = inputs.competitors.filter((item) => inspected(item.snapshot).length > 0).map((item): Site => ({
    id: item.id, domain: item.domain, name: item.name ?? item.domain, own: false, relevance: item.relevance,
    brands: brandTerms(item.domain, names(item.snapshot)), snapshot: item.snapshot,
    pages: inspected(item.snapshot).map((page) => fromSample(page, null)),
  }));
  return { own, competitors, coverage: ownCoverage(inputs, sample.length, auditPages.length) };
}

function ownCoverage(inputs: AnalysisInputs, samplePages: number, auditPages: number): OwnCoverage {
  const base = { samplePages, auditPages };
  const sitemap = inputs.own.snapshot?.sitemap;
  if (samplePages + auditPages === 0) return { ...base, level: 'none', detail: 'No page of your own website could be inspected, so nothing is reported as missing from it.' };
  if (auditPages > 0 && inputs.audit?.scope === 'site') {
    return { ...base, level: 'complete', detail: `Your website: ${auditPages} pages from the latest full Website Audit${samplePages ? `, plus a fresh sample of ${samplePages}` : ''}.` };
  }
  if (sitemap?.listed_complete && samplePages > sitemap.candidates) {
    return { ...base, level: 'complete', detail: `Your website: all ${samplePages} pages it lists (homepage and sitemap).` };
  }
  const listed = sitemap && sitemap.candidates > 0 ? ` of at least ${sitemap.candidates + 1} listed` : '';
  return { ...base, level: 'partial', detail: `Your website: ${samplePages + auditPages} page${samplePages + auditPages === 1 ? '' : 's'}${listed}. A topic not found there may exist on a page that was not inspected.` };
}
