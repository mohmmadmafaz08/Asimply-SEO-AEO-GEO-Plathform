import { decodeHtml } from '../crawl/charset.ts';
import { extractHtml } from '../crawl/html/extract.ts';
import { normalizeUrl } from '../crawl/url-normalize.ts';
import { OutboundError, type OutboundErrorCode } from '../outbound.ts';
import { maskUrl } from './display.ts';
import type { Followed, Follower, RobotsCheck } from './fetch.ts';
import { CompetitorLimitError, type RequestGate } from './gate.ts';
import { COMPETITOR_LIMITS } from './limits.ts';
import { pageContent } from './observe.ts';
import type { PageKind } from './page-kind.ts';
import type { CompetitorPage, PageOutcome } from './snapshot.ts';

// One competitor page: robots.txt at every hop, the request, then extraction. Every failure becomes an outcome on the
// page record; nothing here throws for a single page.

export type PageContext = {
  follow: Follower;
  robots: RobotsCheck;
  gate: RequestGate;
  hosts: ReadonlySet<string>;
  now: () => number;
  /** Normalized final URLs already observed in this crawl. */
  fetched: Set<string>;
  /** Internal link targets (normalized) by the page's final URL, used to relate the inspected pages to each other. */
  links: Map<string, Set<string>>;
};

type Role = CompetitorPage['role'];

export const PAGE_REQUEST = {
  maxBytes: COMPETITOR_LIMITS.maxPageBytes,
  maxRedirects: COMPETITOR_LIMITS.maxRedirects,
  timeoutMs: COMPETITOR_LIMITS.requestTimeoutMs,
  accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.1',
};

type Outcome = { outcome: PageOutcome; errorCode?: string | null; httpStatus?: number | null; fetchedAt?: string | null };

export function pageRecord(url: string, role: Role, kind: PageKind, result: Outcome): CompetitorPage {
  const status = result.httpStatus ?? null;
  return {
    url, url_display: maskUrl(url), role, kind, outcome: result.outcome, error_code: result.errorCode ?? null,
    http_status: status !== null && status >= 100 && status <= 599 ? status : null,
    title: null, description: null, h1: null, headings: [], headings_total: 0, structured_data_types: [], questions: [],
    questions_total: 0, business: { names: [], telephone_declared: false, address_declared: false }, word_count: null,
    h1_count: 0, lang: null, lead: null, canonical: 'none', robots_directives: [], places: [], trust: [], paragraphs: 0, lists: 0,
    internal_links: 0, links_to_sample: [],
    fetched_at: result.fetchedAt ?? null,
  };
}

function outcomeForError(code: OutboundErrorCode): PageOutcome {
  if (code === 'WEBSITE_TIMEOUT') return 'timeout';
  if (code === 'RESPONSE_TOO_LARGE') return 'too_large';
  if (code === 'UNSAFE_DESTINATION') return 'blocked_address';
  return 'fetch_failed';
}

async function observe(ctx: PageContext, result: Extract<Followed, { kind: 'response' }>, role: Role, kind: PageKind) {
  const url = result.finalUrl;
  const fetchedAt = new Date(ctx.now()).toISOString();
  const base = { httpStatus: result.status, fetchedAt };
  if (result.status < 200 || result.status >= 300) return pageRecord(url, role, kind, { ...base, outcome: 'http_error' });
  const contentType = result.headers.get('content-type');
  if (contentType && !/html/i.test(contentType)) return pageRecord(url, role, kind, { ...base, outcome: 'not_html' });
  const normalized = normalizeUrl(url);
  if (normalized.ok && ctx.fetched.has(normalized.normalizedUrl)) return pageRecord(url, role, kind, { ...base, outcome: 'duplicate' });
  if (normalized.ok) ctx.fetched.add(normalized.normalizedUrl);
  const html = decodeHtml(result.body, contentType);
  const observation = await extractHtml(html, { documentUrl: url, hosts: ctx.hosts, observedIn: 'source' });
  if ('error' in observation) {
    const tooLarge = observation.error === 'too_large';
    return pageRecord(url, role, kind, { ...base, outcome: tooLarge ? 'too_large' : 'parse_failed', errorCode: tooLarge ? 'HTML_TOO_LARGE' : 'HTML_TOO_COMPLEX' });
  }
  ctx.links.set(url, new Set(observation.links.filter((link) => link.isInternal && !link.isFragment).flatMap((link) => {
    const to = normalizeUrl(link.toUrl);
    return to.ok ? [to.normalizedUrl] : [];
  })));
  return { ...pageRecord(url, role, kind, { ...base, outcome: 'ok' }),
    ...pageContent(observation, { html, url, robotsHeader: result.headers.get('x-robots-tag') }) };
}

export async function fetchCompetitorPage(ctx: PageContext, url: string, role: Role, kind: PageKind): Promise<CompetitorPage> {
  try {
    const result = await ctx.follow(url, PAGE_REQUEST, ctx.robots);
    if (result.kind === 'response') return await observe(ctx, result, role, kind);
    if (result.kind === 'robots_disallowed') {
      // A robots.txt the budget no longer allowed to fetch is a limit, not a site rule.
      const limited = result.errorCode === 'ROBOTS_FETCH_FAILED' && ctx.gate.stopReason() !== null;
      return pageRecord(url, role, kind, limited
        ? { outcome: 'skipped_limit', errorCode: ctx.gate.stopReason()?.toUpperCase() }
        : { outcome: 'robots_disallowed', errorCode: result.errorCode });
    }
    if (result.kind === 'redirected_offsite') return pageRecord(url, role, kind, { outcome: 'redirected_offsite', httpStatus: result.status });
    return pageRecord(url, role, kind, { outcome: 'fetch_failed', errorCode: result.kind === 'redirect_loop' ? 'REDIRECT_LOOP' : 'TOO_MANY_REDIRECTS' });
  } catch (error) {
    if (error instanceof CompetitorLimitError) return pageRecord(url, role, kind, { outcome: 'skipped_limit', errorCode: error.reason.toUpperCase() });
    if (error instanceof OutboundError) {
      return pageRecord(url, role, kind, { outcome: outcomeForError(error.code), errorCode: error.code, httpStatus: error.httpStatus });
    }
    return pageRecord(url, role, kind, { outcome: 'fetch_failed', errorCode: 'UNEXPECTED_ERROR' });
  }
}
