// Verification (M6 §6): the publicly served page is fetched (our own SSRF-safe GET, never the connector and never
// Firecrawl), parsed with the audit's own HTML parser, and its <title> or meta description compared with the approved
// value. A match means the live page shows the change, nothing more: not rankings, clicks or indexing.
import { parseDocument } from '../crawl/html/document.ts';
import { extractHead } from '../crawl/html/head.ts';

export type FetchedPage = { status: number; contentType: string; text: string };
/** Throws on a failed fetch; an error with { code, httpStatus } is reported as such. */
export type PageFetcher = (url: string) => Promise<FetchedPage>;

export type Observation =
  | { status: 'observed'; value: string | null; httpStatus: number }
  | { status: 'unavailable'; code: string; httpStatus: number | null };

/** Retries after the first check: 1, 5, 30 and 120 minutes (page caches and CDNs delay changes). */
export const VERIFY_DELAYS_MINUTES = [1, 5, 30, 120] as const;

/** How two values are compared: whitespace collapsed, trimmed, Unicode NFC (entities are decoded by the parser). */
export const comparable = (value: string) => value.replace(/\s+/g, ' ').trim().normalize('NFC');

function failureCode(error: unknown): { code: string; httpStatus: number | null } {
  const candidate = error as { code?: unknown; httpStatus?: unknown };
  return { code: typeof candidate?.code === 'string' && /^[A-Z0-9_]{1,64}$/.test(candidate.code) ? candidate.code : 'FETCH_FAILED',
    httpStatus: typeof candidate?.httpStatus === 'number' ? candidate.httpStatus : null };
}

export async function observeField(fetchPage: PageFetcher, url: string, field: 'title' | 'description'): Promise<Observation> {
  let page: FetchedPage;
  try {
    page = await fetchPage(url);
  } catch (error) {
    return { status: 'unavailable', ...failureCode(error) };
  }
  if (!/html/i.test(page.contentType)) return { status: 'unavailable', code: 'NOT_HTML', httpStatus: page.status };
  const document = parseDocument(page.text, url);
  if ('error' in document) return { status: 'unavailable', code: 'PAGE_NOT_PARSED', httpStatus: page.status };
  const head = extractHead(document);
  return { status: 'observed', value: field === 'title' ? head.title : head.metaDescription, httpStatus: page.status };
}

export function verifyOutcome(expected: string, observation: Observation): 'matched' | 'mismatch' | 'unavailable' {
  if (observation.status === 'unavailable') return 'unavailable';
  return observation.value !== null && comparable(observation.value) === comparable(expected) ? 'matched' : 'mismatch';
}

/** The masked details of one check, for the task history (the observed value is capped; never page content). */
export function checkDetails(observation: Observation, attempt: number, outcome: string): Record<string, unknown> {
  return observation.status === 'observed'
    ? { attempt, outcome, http_status: observation.httpStatus, observed_value: (observation.value ?? '').slice(0, 300), matched: outcome === 'matched' }
    : { attempt, outcome, http_status: observation.httpStatus, code: observation.code };
}

/** When the next automatic check is due after attempt n (1-based, the immediate check is attempt 1), or null. */
export function nextCheckAt(attempt: number, now: number): string | null {
  const delay = VERIFY_DELAYS_MINUTES[attempt - 1];
  return delay === undefined ? null : new Date(now + delay * 60_000).toISOString();
}
