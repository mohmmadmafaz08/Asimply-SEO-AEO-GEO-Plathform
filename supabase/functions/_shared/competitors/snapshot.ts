import { z } from 'zod';
import { COMPETITOR_CRAWLER_VERSION, COMPETITOR_LIMITS, MAX_PAGES_PER_COMPETITOR } from './limits.ts';
import { PAGE_KINDS } from './page-kind.ts';

// The stored shape of one competitor crawl (validated by the storage step). Public pages only: what each page declares
// in its own HTML, never traffic, rankings, backlinks, authority or any score. `url` and `homepage_url` are the
// original URLs (service_role only, like every original URL); members see the *_display forms (display.ts).

export const PAGE_OUTCOMES = [
  'ok', 'robots_disallowed', 'redirected_offsite', 'too_large', 'timeout', 'http_error', 'not_html', 'blocked_address',
  'fetch_failed', 'parse_failed', 'duplicate', 'skipped_limit',
] as const;
export type PageOutcome = typeof PAGE_OUTCOMES[number];

/** Claims a page makes about itself in a heading: what it says, never a verified fact or a measure of quality. */
export const TRUST_KINDS = ['testimonials', 'case_studies', 'certifications', 'awards', 'guarantee', 'experience', 'clients', 'partners'] as const;

export const STOP_REASONS = ['completed', 'time_limit', 'request_limit', 'robots_unavailable', 'homepage_failed'] as const;
export type CompetitorStopReason = typeof STOP_REASONS[number];

export const SNAPSHOT_LIMITS = {
  title: 300, description: 500, heading: 200, headings: 40, question: 300, questions: 20, types: 20, names: 5, name: 120, lead: 320,
  places: 8, place: 80, trust: 8, directives: 10, lang: 35,
} as const;

/** schema.org-style names only; anything else is left out rather than shown. */
export const TYPE_NAME = /^[A-Za-z][A-Za-z0-9]{0,63}$/;
const ERROR_CODE = /^[A-Z0-9_]{1,64}$/;
const httpUrl = z.string().max(2048).regex(/^https?:\/\//);
const isoTime = z.iso.datetime();

export const competitorPageSchema = z.object({
  url: httpUrl,
  url_display: z.string().max(2048),
  role: z.enum(['homepage', 'sitemap']),
  kind: z.enum(PAGE_KINDS),
  outcome: z.enum(PAGE_OUTCOMES),
  error_code: z.string().regex(ERROR_CODE).nullable(),
  http_status: z.number().int().min(100).max(599).nullable(),
  title: z.string().max(SNAPSHOT_LIMITS.title).nullable(),
  description: z.string().max(SNAPSHOT_LIMITS.description).nullable(),
  h1: z.string().max(SNAPSHOT_LIMITS.heading).nullable(),
  /** H1-H6 outside navigation and footer, in document order. */
  headings: z.array(z.object({ level: z.number().int().min(1).max(6), text: z.string().min(1).max(SNAPSHOT_LIMITS.heading) }))
    .max(SNAPSHOT_LIMITS.headings),
  headings_total: z.number().int().min(0),
  structured_data_types: z.array(z.string().regex(TYPE_NAME)).max(SNAPSHOT_LIMITS.types),
  questions: z.array(z.object({
    question: z.string().min(1).max(SNAPSHOT_LIMITS.question),
    source: z.enum(['heading', 'summary', 'button', 'dt', 'json_ld']),
    answer_present: z.boolean(),
    in_faq_section: z.boolean(),
  })).max(SNAPSHOT_LIMITS.questions),
  questions_total: z.number().int().min(0),
  /** As declared by the page (Open Graph, JSON-LD, footer copyright): declarations, not verified facts. */
  business: z.object({
    names: z.array(z.string().min(1).max(SNAPSHOT_LIMITS.name)).max(SNAPSHOT_LIMITS.names),
    telephone_declared: z.boolean(),
    address_declared: z.boolean(),
  }),
  word_count: z.number().int().min(0).nullable(),
  h1_count: z.number().int().min(0),
  lang: z.string().max(SNAPSHOT_LIMITS.lang).nullable(),
  /** The first full paragraph after the main heading, capped: the page's own description of its offer. */
  lead: z.string().max(SNAPSHOT_LIMITS.lead).nullable(),
  canonical: z.enum(['self', 'other', 'none', 'multiple']),
  /** Robots directives the page declares (meta robots and X-Robots-Tag), lower case. */
  robots_directives: z.array(z.string().regex(/^[a-z][a-z-]{1,30}$/)).max(SNAPSHOT_LIMITS.directives),
  /** Place names declared in structured data addresses and service areas. */
  places: z.array(z.string().min(1).max(SNAPSHOT_LIMITS.place)).max(SNAPSHOT_LIMITS.places),
  trust: z.array(z.object({ kind: z.enum(TRUST_KINDS), text: z.string().min(1).max(SNAPSHOT_LIMITS.heading) })).max(SNAPSHOT_LIMITS.trust),
  paragraphs: z.number().int().min(0),
  lists: z.number().int().min(0),
  internal_links: z.number().int().min(0),
  /** Positions (in `pages`) of the other inspected pages this page links to. */
  links_to_sample: z.array(z.number().int().min(0).max(50)).max(MAX_PAGES_PER_COMPETITOR),
  fetched_at: isoTime.nullable(),
});
export type CompetitorPage = z.infer<typeof competitorPageSchema>;

const counts = z.number().int().min(0);

export const competitorSnapshotSchema = z.object({
  crawler_version: z.literal(COMPETITOR_CRAWLER_VERSION),
  extractor_version: z.string().min(1).max(20),
  scope_label: z.literal('public_pages_only'),
  domain: z.string().min(1).max(253),
  homepage_url: httpUrl,
  homepage_url_display: z.string().max(2048),
  started_at: isoTime,
  finished_at: isoTime,
  stop_reason: z.enum(STOP_REASONS),
  robots: z.object({
    status: z.enum(['found', 'not_found', 'error']),
    error_code: z.string().regex(ERROR_CODE).nullable(),
    http_status: z.number().int().min(100).max(599).nullable(),
    crawl_delay_ms: counts,
  }),
  sitemap: z.object({
    files_fetched: counts, files_failed: counts, files_skipped: counts, urls_listed: counts, truncated: z.boolean(),
    candidates: counts,
    dropped: z.object({ offsite: counts, invalid: counts, non_html: counts, query: counts, private: counts, homepage: counts, duplicate: counts }),
    robots_disallowed: counts,
    /** Every candidate page address, kept only when the list is short enough to be complete. */
    listed: z.array(httpUrl).max(COMPETITOR_LIMITS.maxListedPages),
    listed_complete: z.boolean(),
  }),
  requests: counts.max(COMPETITOR_LIMITS.maxRequests),
  pages: z.array(competitorPageSchema).max(MAX_PAGES_PER_COMPETITOR + COMPETITOR_LIMITS.maxRecordedSkips),
  outcome_summary: z.record(z.enum(PAGE_OUTCOMES), counts),
});
export type CompetitorSnapshot = z.infer<typeof competitorSnapshotSchema>;

export function summarizeOutcomes(pages: CompetitorPage[]): Record<PageOutcome, number> {
  const summary = Object.fromEntries(PAGE_OUTCOMES.map((outcome) => [outcome, 0])) as Record<PageOutcome, number>;
  for (const page of pages) summary[page.outcome] += 1;
  return summary;
}
