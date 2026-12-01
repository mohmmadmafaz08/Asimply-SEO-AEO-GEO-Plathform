import { countWords } from './html/questions.ts';
import { canonicalKind } from './html/head.ts';
import { EXTRACTOR_VERSION, extractHtml, type HtmlObservation } from './html/extract.ts';
import { assessIndexability, linkHeaderCanonicals } from './indexability.ts';
import type { ProviderPage } from './provider.ts';
import { evaluatePageRules } from './rules/engine.ts';
import type { CrawlScope } from './scope.ts';
import type { SourceObservation } from './source.ts';
import { normalizeUrl, urlHash } from './url-normalize.ts';

export type { SourceObservation } from './source.ts';

// Builds the row save_crawled_page stores from the rendered HTML (Firecrawl rawHtml) and the
// server's own response, plus the internal links to follow and the page's audit findings. Every
// signal family reports whether it was collected, truncated, unavailable or not checked; absent
// values are null or empty only when the family was collected. Provider markdown is a fallback
// word count with its own provenance (content_stats.word_count_source); it never makes an HTML
// signal family "collected".

export type PageExtraction = { page: Record<string, unknown>; links: string[] };
export type ExtractPage = (input: {
  url: string; finalUrl: string; provider: ProviderPage; source: SourceObservation; scope: CrawlScope;
  /** True only when a sitemap is known to list the URL. */
  inSitemap?: boolean;
}) => Promise<PageExtraction>;

type Status = 'collected' | 'truncated' | 'unavailable' | 'not_checked';

/** Database bounds for a page's structured data rows and its type list. */
const MAX_STRUCTURED_ROWS = 50;
const MAX_STRUCTURED_TYPES = 50;

/** What happened to one HTML observation: parsed, absent, or refused by the parser limits. */
type HtmlOutcome = 'parsed' | 'missing' | 'too_large' | 'too_complex';
type Observed = { parsed: HtmlObservation | null; outcome: HtmlOutcome };

async function observe(html: string | null, documentUrl: string, scope: CrawlScope, observedIn: 'rendered' | 'source'): Promise<Observed> {
  if (!html) return { parsed: null, outcome: 'missing' };
  const result = await extractHtml(html, { documentUrl, hosts: scope.hosts, observedIn });
  return 'error' in result ? { parsed: null, outcome: result.error } : { parsed: result, outcome: 'parsed' };
}

function sourceHead(source: SourceObservation, observed: Observed, linkCanonicals: string[]): Record<string, unknown> {
  if (source.status !== 'collected') return { status: source.status, reason: source.reason };
  const parsed = observed.parsed;
  return {
    status: 'collected', http_status: source.httpStatus, final_url: source.finalUrl, content_type: source.contentType,
    x_robots_tag: source.xRobotsTag, link_header_canonicals: linkCanonicals,
    html: observed.outcome === 'missing' ? 'not_html' : observed.outcome,
    title: parsed?.head.title ?? null, meta_description: parsed?.head.metaDescription ?? null,
    canonicals: parsed?.head.canonicals ?? [], meta_robots: parsed?.head.metaRobots ?? null,
    lang: parsed?.head.lang ?? null, hreflang_count: parsed?.head.hreflang.length ?? 0,
    structured_data_types: parsed?.structuredDataTypes ?? [],
  };
}

function differences(rendered: HtmlObservation, source: HtmlObservation): string[] {
  const firstCanonical = (o: HtmlObservation) => {
    const first = o.head.canonicals[0];
    const normalized = first ? normalizeUrl(first) : null;
    return normalized?.ok ? normalized.normalizedUrl : null;
  };
  const sorted = (values: string[]) => JSON.stringify([...values].sort());
  const pairs: Array<[string, unknown, unknown]> = [
    ['title', rendered.head.title, source.head.title],
    ['meta_description', rendered.head.metaDescription, source.head.metaDescription],
    ['canonical', firstCanonical(rendered), firstCanonical(source)],
    ['meta_robots', rendered.head.metaRobots, source.head.metaRobots],
    ['lang', rendered.head.lang, source.head.lang],
    ['hreflang', sorted(rendered.head.hreflang.map((h) => `${h.hreflang} ${h.href}`)), sorted(source.head.hreflang.map((h) => `${h.hreflang} ${h.href}`))],
    ['structured_data', sorted(rendered.structuredDataTypes), sorted(source.structuredDataTypes)],
  ];
  return pairs.filter(([, a, b]) => a !== b).map(([field]) => field);
}

function familyStatus(rendered: HtmlObservation | null, family: keyof HtmlObservation['truncation']): Status {
  if (!rendered) return 'unavailable';
  return rendered.truncation[family] || rendered.truncation.nodes ? 'truncated' : 'collected';
}

/** Structured data rows of both observations, capped together, with the total found. */
function structuredRows(rendered: HtmlObservation | null, source: HtmlObservation | null) {
  const found = (o: HtmlObservation | null) => (o ? o.truncation.structured_data?.total ?? o.structuredData.length : 0);
  const all = [...(rendered?.structuredData ?? []), ...(source?.structuredData ?? [])];
  return { rows: all.slice(0, MAX_STRUCTURED_ROWS), total: found(rendered) + found(source) };
}

export const buildPageRecord: ExtractPage = async ({ finalUrl, provider, source, scope, inSitemap = false }) => {
  const renderedObserved = await observe(provider.rawHtml, finalUrl, scope, 'rendered');
  const rendered = renderedObserved.parsed;
  const sourceObserved: Observed = source.status === 'collected'
    ? await observe(source.html, source.finalUrl, scope, 'source') : { parsed: null, outcome: 'missing' };
  const sourceParsed = sourceObserved.parsed;
  const linkHeader = source.status === 'collected' ? linkHeaderCanonicals(source.linkHeader, source.finalUrl) : { canonicals: [], invalid: 0 };
  const linkCanonicals = linkHeader.canonicals;
  const canonicals = [...(rendered?.head.canonicals ?? []), ...linkCanonicals];
  const invalidCanonicals = (rendered?.head.canonicalInvalid ?? 0) + linkHeader.invalid;
  const kind = rendered || linkCanonicals.length || linkHeader.invalid
    ? canonicalKind(canonicals, invalidCanonicals, finalUrl) : null;
  const distinctCanonical = kind === 'self' || kind === 'other' ? canonicals[0] : null;
  const headersChecked = source.status === 'collected';
  const index = assessIndexability({
    httpStatus: provider.httpStatus,
    renderedRobots: rendered ? [rendered.head.metaRobots, rendered.head.metaGooglebot] : [],
    sourceRobots: sourceParsed ? [sourceParsed.head.metaRobots, sourceParsed.head.metaGooglebot] : null,
    xRobotsTag: headersChecked ? source.xRobotsTag : null,
    headersChecked,
    directivesChecked: rendered !== null || sourceParsed !== null,
    canonicalKind: kind ?? 'missing',
  });
  const sourceStatus: Status = source.status === 'collected' ? 'collected' : source.status;
  const structured = structuredRows(rendered, sourceParsed);
  const structuredTruncated = structured.total > structured.rows.length;
  const types = rendered?.structuredDataTypes ?? null;
  const truncatedFields = [...(rendered?.head.truncatedFields ?? []),
    ...(types && types.length > MAX_STRUCTURED_TYPES ? ['structured_data_types'] : [])];
  const truncation = rendered && structuredTruncated
    ? { ...rendered.truncation, structured_data: { kept: structured.rows.length, total: structured.total } }
    : rendered?.truncation;
  // Evidence for the canonical rules, from both declaration sources (bounded like the Link header list).
  const canonicalEvidence = { candidates: [...new Set(canonicals)].slice(0, 10), invalid: invalidCanonicals };
  const wordCountSource = rendered ? 'html' : provider.markdown ? 'provider_markdown' : 'none';

  const links = await Promise.all((rendered?.links ?? []).map(async (link) => ({
    to_url: link.toUrl, to_url_hash: await urlHash(link.toUrl), is_internal: link.isInternal, is_fragment: link.isFragment,
    rel: link.rel, target_blank: link.targetBlank, anchor_text: link.anchorText, in_landmark: link.landmark, occurrences: link.occurrences,
  })));

  const page = {
    final_url: finalUrl,
    http_status: provider.httpStatus,
    fetch_status: 'fetched',
    title: rendered?.head.title ?? null,
    meta_description: rendered?.head.metaDescription ?? null,
    lang: rendered?.head.lang ?? null,
    canonical_url: distinctCanonical,
    canonical_kind: kind,
    meta_robots: rendered?.head.metaRobots ?? null,
    x_robots_tag: headersChecked ? source.xRobotsTag : null,
    indexability: index.indexability,
    indexability_reasons: index.reasons,
    hreflang: rendered?.head.hreflang ?? null,
    h1_count: rendered?.content.h1Count ?? null,
    word_count: rendered?.content.wordCount ?? countWords(provider.markdown),
    internal_link_count: rendered?.content.internalLinks ?? 0,
    external_link_count: rendered?.content.externalLinks ?? 0,
    content_hash: rendered?.content.contentHash ?? null,
    simhash: rendered?.content.simhash ?? null,
    structured_data_types: types?.slice(0, MAX_STRUCTURED_TYPES) ?? null,
    redirect_chain: headersChecked ? source.redirectChain : null,
    social: rendered?.head.social ?? null,
    head_source: sourceHead(source, sourceObserved, linkCanonicals),
    head_source_differs: rendered && sourceParsed ? differences(rendered, sourceParsed) : null,
    content_stats: rendered ? {
      extractor_version: EXTRACTOR_VERSION,
      paragraphs: rendered.content.paragraphs, lists: rendered.content.lists, list_items: rendered.content.listItems,
      tables: rendered.content.tables, forms: rendered.content.forms, images: rendered.content.images,
      landmarks: rendered.content.landmarks, headings_total: rendered.content.headingsTotal,
      non_http_links: rendered.content.nonHttpLinks, title_count: rendered.head.titleCount,
      meta_description_count: rendered.head.metaDescriptionCount, canonical_invalid: rendered.head.canonicalInvalid,
      hreflang_invalid: rendered.head.hreflangInvalid, social_invalid_urls: rendered.head.socialInvalidUrls,
      truncated_fields: truncatedFields, truncation,
      embedded_documents_excluded: rendered.embeddedDocumentsExcluded,
      // Positions of stored questions whose answer_words is a lower bound (answer text read was capped).
      answer_words_capped: rendered.questions.flatMap((q, position) => (q.answerWordsCapped ? [position] : [])),
      word_count_source: wordCountSource, canonical: canonicalEvidence,
    } : { extractor_version: EXTRACTOR_VERSION, rendered_html: renderedObserved.outcome, word_count_source: wordCountSource,
      canonical: canonicalEvidence },
    signal_status: {
      rendered_head: !rendered ? 'unavailable' : truncatedFields.length > 0 ? 'truncated' : 'collected',
      source_head: sourceStatus,
      response_headers: sourceStatus,
      redirects: sourceStatus,
      headings: familyStatus(rendered, 'headings'),
      links: familyStatus(rendered, 'links'),
      images: familyStatus(rendered, 'images'),
      structured_data: structuredTruncated ? 'truncated' : familyStatus(rendered, 'structured_data'),
      questions: familyStatus(rendered, 'questions'),
      entities: familyStatus(rendered, 'entities'),
      content: !rendered ? 'unavailable' : rendered.truncation.nodes || rendered.truncation.content ? 'truncated' : 'collected',
    },
    headings: (rendered?.headings ?? []).map((h) => ({ level: h.level, text: h.text, in_landmark: h.landmark, is_question: h.isQuestion })),
    links,
    images: (rendered?.images ?? []).map((i) => ({ src: i.src, src_kind: i.srcKind, alt: i.alt, width: i.width, height: i.height,
      loading: i.loading, in_landmark: i.landmark, is_external: i.isExternal })),
    questions: (rendered?.questions ?? []).map((q) => ({ source_kind: q.sourceKind, question: q.question,
      answer_present: q.answerPresent, answer_words: q.answerWords, in_faq_section: q.inFaqSection })),
    entities: (rendered?.entities ?? []).map((e) => ({ kind: e.kind, value: e.value, source: e.source, observed_in: e.observedIn })),
    structured_data: structured.rows.map((s) => ({ format: s.format, observed_in: s.observedIn, types: s.types, parse_ok: s.parseOk,
      error: s.error, item_count: s.itemCount, property_keys: s.propertyKeys })),
  };
  const follow = (rendered?.links ?? []).filter((link) => link.isInternal).map((link) => link.toUrl);
  return { page: { ...page, findings: evaluatePageRules(page, { inSitemap }) }, links: follow };
};
