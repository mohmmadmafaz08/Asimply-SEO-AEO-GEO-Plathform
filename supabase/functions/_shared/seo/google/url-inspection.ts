// Search Console URL Inspection API (v1 urlInspection/index:inspect), read-only with the webmasters.readonly scope.
// Only the index status is kept, validated with zod; referring URLs, sitemaps and other parts of the provider response
// are discarded and never stored or returned. One request per call (no automatic retry), so each request is counted
// once against the project's inspection quota.
import { z } from 'zod';
import { GoogleApiError, googleRequest, type HttpDeps } from './http.ts';

const ENUM = /^[A-Z_]{1,64}$/;
const httpUrl = z.string().max(2048).regex(/^https?:\/\//);

const indexStatusSchema = z.object({
  verdict: z.enum(['PASS', 'PARTIAL', 'FAIL', 'NEUTRAL', 'VERDICT_UNSPECIFIED']).optional(),
  coverageState: z.string().max(200).optional(),
  robotsTxtState: z.string().regex(ENUM).optional(),
  indexingState: z.string().regex(ENUM).optional(),
  pageFetchState: z.string().regex(ENUM).optional(),
  crawledAs: z.string().regex(ENUM).optional(),
  lastCrawlTime: z.string().datetime({ offset: true }).optional(),
  googleCanonical: httpUrl.optional(),
  userCanonical: httpUrl.optional(),
}).passthrough();

const responseSchema = z.object({
  inspectionResult: z.object({ indexStatusResult: indexStatusSchema.optional() }).passthrough(),
}).passthrough();

export type InspectionResult = {
  page_url: string;
  verdict: string | null;
  coverage_state: string | null;
  robots_txt_state: string | null;
  indexing_state: string | null;
  page_fetch_state: string | null;
  crawled_as: string | null;
  last_crawl_time: string | null;
  google_canonical: string | null;
  user_canonical: string | null;
  /** Null when Google reported only one of the two canonicals (nothing to compare). */
  canonical_match: boolean | null;
};

function canonicalKey(url: string): string {
  try {
    const parsed = new URL(url);
    parsed.hash = '';
    return parsed.toString().replace(/\/$/, '');
  } catch {
    return url;
  }
}

export async function inspectUrl(deps: HttpDeps, endpoint: string, accessToken: string, siteUrl: string, pageUrl: string): Promise<InspectionResult> {
  const body = await googleRequest(deps, endpoint, {
    method: 'POST',
    headers: { authorization: `Bearer ${accessToken}`, accept: 'application/json', 'content-type': 'application/json' },
    body: JSON.stringify({ inspectionUrl: pageUrl, siteUrl }),
  });
  const parsed = responseSchema.safeParse(body);
  if (!parsed.success) throw new GoogleApiError('GOOGLE_INVALID_RESPONSE', 'Search Console returned an invalid URL inspection result.');
  const status = parsed.data.inspectionResult.indexStatusResult ?? {};
  const google = status.googleCanonical ?? null;
  const declared = status.userCanonical ?? null;
  return {
    page_url: pageUrl,
    verdict: status.verdict ?? null,
    coverage_state: status.coverageState ?? null,
    robots_txt_state: status.robotsTxtState ?? null,
    indexing_state: status.indexingState ?? null,
    page_fetch_state: status.pageFetchState ?? null,
    crawled_as: status.crawledAs ?? null,
    last_crawl_time: status.lastCrawlTime ?? null,
    google_canonical: google,
    user_canonical: declared,
    canonical_match: google && declared ? canonicalKey(google) === canonicalKey(declared) : null,
  };
}

/** The page belongs to the property: same origin and path prefix (URL-prefix) or the domain or a subdomain (domain). */
export function urlInProperty(pageUrl: string, propertyUrl: string): boolean {
  let page: URL;
  try {
    page = new URL(pageUrl);
  } catch {
    return false;
  }
  if (page.protocol !== 'https:' && page.protocol !== 'http:') return false;
  if (propertyUrl.startsWith('sc-domain:')) {
    const domain = propertyUrl.slice('sc-domain:'.length).toLowerCase();
    const host = page.hostname.toLowerCase();
    return host === domain || host.endsWith(`.${domain}`);
  }
  return pageUrl.startsWith(propertyUrl);
}
