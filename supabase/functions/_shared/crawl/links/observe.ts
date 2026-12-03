import { OutboundError } from '../../outbound.ts';
import type { CrawlScope } from '../scope.ts';
import { redactQuery } from '../url-redact.ts';
import { type HttpMethod, LINK_CHECK_LIMITS, type LinkObservation, type StatusFetch } from './types.ts';

// One observation of a link target: HEAD first, a GET to the same URL when HEAD may be
// unsupported or answered 404/410 (bodies are never downloaded), and redirects followed hop by hop.
// Scope and robots are checked before every request, the crawl delay separates requests, and each
// request is accounted (beginRequest) before it is sent.

export type ObserveInput = {
  url: string;
  scope: CrawlScope;
  robotsAllows: (url: string) => Promise<'allowed' | 'blocked' | 'unknown'>;
  fetch: StatusFetch;
  pause: (ms: number) => Promise<void>;
  crawlDelayMs: number;
  beginRequest: () => Promise<boolean>;
};

/** HEAD answers that a GET may contradict (unsupported HEAD, HEAD-only blocking, missing pages). */
const GET_FALLBACK = new Set([400, 401, 403, 404, 405, 410, 501]);

const withoutFragment = (url: string): string => url.replace(/#.*$/, '');

/**
 * URL as stored evidence: http(s) only, no credentials or fragment, sensitive query values redacted,
 * at most 2,048 characters. A destination outside the site keeps only origin and path.
 */
export function evidenceUrl(raw: string, scope: CrawlScope): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  Object.assign(url, { hash: '', username: '', password: '' });
  if (!scope.hosts.has(url.hostname.toLowerCase().replace(/\.$/, ''))) url.search = '';
  redactQuery(url);
  return url.href.length <= 2048 ? url.href : null;
}

function nextHop(location: string | null, current: string): string | null {
  if (!location) return null;
  try {
    return new URL(location, current).href;
  } catch {
    return null;
  }
}

async function refusal(input: ObserveInput, url: string): Promise<LinkObservation['refused']> {
  const scoped = input.scope.classify(url);
  if (scoped.decision === 'invalid' || scoped.decision === 'out_of_scope') return 'scope';
  const robots = await input.robotsAllows(url);
  if (robots === 'blocked') return 'robots';
  return robots === 'unknown' ? 'robots_unknown' : null;
}

export async function observeLink(input: ObserveInput): Promise<LinkObservation> {
  const seen: LinkObservation = {
    method: null, status: null, head_status: null, final_url: null, hops: 0, error: null, refused: null, requests: [],
  };
  const visited = new Set<string>();
  let current = input.url;
  let method: HttpMethod = 'HEAD';
  while (true) {
    seen.final_url = evidenceUrl(current, input.scope);
    const refused = await refusal(input, current);
    if (refused) return { ...seen, refused };
    if (seen.requests.length >= LINK_CHECK_LIMITS.requestsPerObservation) return { ...seen, error: 'TOO_MANY_REDIRECTS' };
    if (seen.requests.length > 0) await input.pause(input.crawlDelayMs);
    if (!(await input.beginRequest())) return { ...seen, refused: 'budget' };
    visited.add(withoutFragment(current));
    const lower = method === 'HEAD' ? 'head' : 'get';
    const requested = seen.final_url;
    let answer: { status: number; location: string | null };
    try {
      answer = await input.fetch(current, method);
    } catch (error) {
      if (!(error instanceof OutboundError)) throw error;
      seen.requests.push({ method: lower, url: requested, status: null, error: error.code });
      return { ...seen, method: lower, status: null, error: error.code };
    }
    seen.requests.push({ method: lower, url: requested, status: answer.status, error: null });
    Object.assign(seen, { method: lower, status: answer.status });
    if (method === 'HEAD') seen.head_status = answer.status;
    if (answer.status >= 300 && answer.status < 400 && answer.status !== 304) {
      const next = nextHop(answer.location, current);
      if (!next) return { ...seen, error: 'INVALID_REDIRECT' };
      if (visited.has(withoutFragment(next))) return { ...seen, error: 'REDIRECT_LOOP' };
      if (seen.hops >= LINK_CHECK_LIMITS.maxRedirects) return { ...seen, error: 'TOO_MANY_REDIRECTS' };
      seen.hops += 1;
      current = next;
      continue;
    }
    if (method === 'HEAD' && GET_FALLBACK.has(answer.status)) {
      method = 'GET';
      continue;
    }
    return { ...seen };
  }
}
