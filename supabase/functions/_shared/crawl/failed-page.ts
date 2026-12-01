import { EXTRACTOR_VERSION } from './html/extract.ts';
import { evaluatePageRules } from './rules/engine.ts';
import type { SourceObservation } from './source.ts';

// The record stored for a URL whose fetch failed for good (complete_crawl_url with a failed page).
// Nothing was read from the page, so every HTML family is unavailable and only availability rules
// can apply; the server-side response (when our own request got one) is kept as evidence.

const HTML_FAMILIES = ['rendered_head', 'headings', 'links', 'images', 'structured_data', 'questions', 'entities', 'content'];

export function buildFailedPageRecord(input: { code: string; source: SourceObservation | null }): Record<string, unknown> {
  const { code, source } = input;
  const sourceStatus = source?.status ?? 'not_checked';
  const collected = source?.status === 'collected' ? source : null;
  const record = {
    fetch_status: 'failed',
    fetch_error_code: code,
    http_status: null,
    redirect_chain: collected ? collected.redirectChain : null,
    head_source: collected
      ? { status: 'collected', http_status: collected.httpStatus, final_url: collected.finalUrl }
      : { status: sourceStatus, reason: source && source.status !== 'collected' ? source.reason : 'not_requested' },
    title: null,
    meta_description: null,
    canonical_url: null,
    canonical_kind: null,
    indexability_reasons: null,
    h1_count: null,
    headings: [],
    word_count: 0,
    structured_data: [],
    content_stats: { extractor_version: EXTRACTOR_VERSION, rendered_html: 'not_fetched', word_count_source: 'none' },
    signal_status: {
      ...Object.fromEntries(HTML_FAMILIES.map((family) => [family, 'unavailable'])),
      // Our request's status and redirects are kept; its headers and HTML are not stored for a failed page.
      source_head: source ? (sourceStatus === 'collected' ? 'unavailable' : sourceStatus) : 'not_checked',
      response_headers: source ? (sourceStatus === 'collected' ? 'unavailable' : sourceStatus) : 'not_checked',
      redirects: sourceStatus,
    },
  };
  return { ...record, findings: evaluatePageRules(record, { inSitemap: false }) };
}
