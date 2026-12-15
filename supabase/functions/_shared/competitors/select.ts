import type { CrawlScope } from '../crawl/scope.ts';
import { significantStems } from '../seo/insights/text.ts';
import { isLowValuePath, isPrivatePath, type PageKind, pageKind } from './page-kind.ts';

// Which sitemap URLs a competitor crawl may request, in a fixed order that does not depend on the order of the
// sitemap: only same-site HTML-looking URLs without a query string, never sign-in, account or cart areas. First the page
// whose address names each of the project's own products or services (the pages worth comparing), then kinds of page in
// a fixed sequence that favours service pages, then other pages, then listings and legal pages; within each group the
// shortest paths first.

export type Candidate = { url: string; normalizedUrl: string; kind: PageKind };

export type CandidateDrop = 'offsite' | 'invalid' | 'non_html' | 'query' | 'private' | 'homepage' | 'duplicate';

export type CandidateSet = { ranked: Candidate[]; dropped: Record<CandidateDrop, number> };

/** The order kinds are taken in, repeated until every page of these kinds is placed. */
const SEQUENCE: PageKind[] = ['service', 'pricing', 'service', 'about', 'service', 'case_study', 'service', 'faq', 'industry', 'process',
  'comparison', 'contact', 'article', 'location'];
const PREFERRED = new Set<PageKind>(SEQUENCE);
/** At most this many pages are chosen because they name an offering, so other kinds keep a place. */
const MAX_FOCUS = 5;

type Ranked = Candidate & { path: string; host: string; https: boolean; low: boolean };

/** Code-unit order: the same result in every runtime and locale. */
export const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function compare(a: Ranked, b: Ranked): number {
  const depth = (item: Ranked) => item.path.split('/').filter(Boolean).length;
  return depth(a) - depth(b) || a.path.length - b.path.length || byText(a.path, b.path)
    || Number(b.https) - Number(a.https) || a.host.length - b.host.length || byText(a.url, b.url);
}

/** The first page (in sorted order, articles last) whose path names each offering; it is a service page for the crawl. */
function focused(items: Ranked[], offerings: string[]): Ranked[] {
  const chosen: Ranked[] = [];
  for (const offering of offerings) {
    if (chosen.length >= MAX_FOCUS) break;
    const wanted = significantStems(offering);
    if (wanted.length === 0) continue;
    const names = (item: Ranked) => {
      const stems = new Set(significantStems(item.path.replace(/[/_.-]+/g, ' ')));
      return wanted.every((stem) => stems.has(stem));
    };
    const matches = items.filter((item) => !item.low && !chosen.includes(item) && names(item));
    const match = matches.find((item) => item.kind === 'service' || item.kind === 'other') ?? matches[0];
    if (match) chosen.push(match.kind === 'other' ? Object.assign(match, { kind: 'service' as const }) : match);
  }
  return chosen;
}

/** Offering pages, then the kind sequence, then the other pages, then low-value ones. */
function interleave(items: Ranked[], offerings: string[]): Ranked[] {
  const ordered = focused(items, offerings);
  const rest = items.filter((item) => !ordered.includes(item));
  const queues = new Map(SEQUENCE.map((kind) => [kind, rest.filter((item) => !item.low && item.kind === kind)]));
  while ([...queues.values()].some((queue) => queue.length > 0)) {
    for (const kind of SEQUENCE) {
      const next = queues.get(kind)?.shift();
      if (next) ordered.push(next);
    }
  }
  ordered.push(...rest.filter((item) => !item.low && !PREFERRED.has(item.kind)), ...rest.filter((item) => item.low));
  return ordered;
}

const PAGE_SITEMAP = /page|service|solution|product|industr|case|compan|about/i;
const FEED_SITEMAP = /post|blog|news|article|author|categor|tag|image|video|attachment|archive|event|job|press/i;

/** Large websites split their sitemap and often list posts first. Only a few files are read: page lists come first. */
export function orderSitemaps(urls: string[]): string[] {
  const rank = (url: string) => {
    const name = url.replace(/^https?:\/\/[^/]+/i, '');
    return FEED_SITEMAP.test(name) ? 2 : PAGE_SITEMAP.test(name) ? 0 : 1;
  };
  return [...urls].sort((a, b) => rank(a) - rank(b));
}

export function rankCandidates(urls: string[], options: { scope: CrawlScope; exclude: ReadonlySet<string>; offerings?: string[] }): CandidateSet {
  const dropped: Record<CandidateDrop, number> = { offsite: 0, invalid: 0, non_html: 0, query: 0, private: 0, homepage: 0, duplicate: 0 };
  const eligible: Ranked[] = [];
  for (const raw of urls) {
    const scoped = options.scope.classify(raw);
    if (scoped.decision === 'invalid' || !scoped.url || !scoped.normalizedUrl) { dropped.invalid += 1; continue; }
    if (scoped.decision === 'out_of_scope') { dropped.offsite += 1; continue; }
    if (scoped.decision === 'non_html') { dropped.non_html += 1; continue; }
    const parsed = new URL(scoped.url);
    if (parsed.search !== '') { dropped.query += 1; continue; }
    if (isPrivatePath(parsed.pathname)) { dropped.private += 1; continue; }
    const kind = pageKind(scoped.url);
    if (kind === 'homepage' || options.exclude.has(scoped.normalizedUrl)) { dropped.homepage += 1; continue; }
    eligible.push({
      url: scoped.url, normalizedUrl: scoped.normalizedUrl, kind, path: parsed.pathname,
      host: parsed.hostname, https: parsed.protocol === 'https:', low: isLowValuePath(parsed.pathname),
    });
  }
  eligible.sort(compare);
  // The same page under http/https or www/apex is one candidate: the first in sorted order (HTTPS, shorter host) wins.
  const seen = new Set<string>();
  const unique = eligible.filter((item) => {
    const key = `${item.host.replace(/^www\./, '')}${item.path}`;
    if (seen.has(key)) {
      dropped.duplicate += 1;
      return false;
    }
    seen.add(key);
    return true;
  });
  return {
    ranked: interleave(unique, options.offerings ?? []).map(({ url, normalizedUrl, kind }) => ({ url, normalizedUrl, kind })),
    dropped,
  };
}
