import { CRAWL_LIMITS } from './config.ts';

// One URL normalization for the crawler. The database derives the seed with the same rule as
// seedUrl() below and hashes with sha256(convert_to(normalized_url, 'UTF8')); urlHash() matches.

export type NormalizeFailure = 'invalid' | 'unsupported_scheme' | 'credentials' | 'too_long';
export type NormalizeResult =
  | { ok: true; url: string; normalizedUrl: string }
  | { ok: false; reason: NormalizeFailure };

const TRACKING_PARAMS = new Set(['gclid', 'fbclid', 'msclkid']);
const UNRESERVED = /[A-Za-z0-9\-._~]/;

/** Uppercases percent-escapes and decodes the ones that stand for unreserved characters (RFC 3986 6.2.2). */
function normalizePercentEncoding(value: string): string {
  return value.replace(/%[0-9a-fA-F]{2}/g, (escape) => {
    const char = String.fromCharCode(parseInt(escape.slice(1), 16));
    return UNRESERVED.test(char) ? char : escape.toUpperCase();
  });
}

function parameterName(segment: string): string {
  const raw = segment.split('=', 1)[0].replace(/\+/g, ' ');
  try {
    return decodeURIComponent(raw).toLowerCase();
  } catch {
    return raw.toLowerCase();
  }
}

function isTrackingParameter(name: string): boolean {
  return name.startsWith('utm_') || TRACKING_PARAMS.has(name);
}

/** Removes tracking parameters; every other segment keeps its position, repeats and encoding. */
function normalizeQuery(search: string): string {
  if (search.length <= 1) return '';
  const kept = search.slice(1).split('&')
    .filter((segment) => !isTrackingParameter(parameterName(segment)))
    .map(normalizePercentEncoding);
  const query = kept.join('&');
  return query ? `?${query}` : '';
}

export function normalizeUrl(raw: string, base?: string): NormalizeResult {
  let parsed: URL;
  try {
    parsed = base === undefined ? new URL(raw.trim()) : new URL(raw.trim(), base);
  } catch {
    return { ok: false, reason: 'invalid' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return { ok: false, reason: 'unsupported_scheme' };
  if (parsed.username || parsed.password) return { ok: false, reason: 'credentials' };
  if (!parsed.hostname) return { ok: false, reason: 'invalid' };
  parsed.hash = '';

  const url = parsed.toString();
  const normalizedUrl = `${parsed.protocol}//${parsed.host}${normalizePercentEncoding(parsed.pathname || '/')}${
    normalizeQuery(parsed.search)}`;
  if (url.length > CRAWL_LIMITS.maxUrlLength || normalizedUrl.length > CRAWL_LIMITS.maxUrlLength) {
    return { ok: false, reason: 'too_long' };
  }
  return { ok: true, url, normalizedUrl };
}

/**
 * The frontier seed for a project's stored normalized URL, exactly as app_private.crawl_seed_url()
 * computes it in SQL: a bare origin gets "/", then percent-escapes are normalized.
 */
export function seedUrl(projectNormalizedUrl: string): string {
  const withPath = /^https?:\/\/[^/?#]+$/.test(projectNormalizedUrl) ? `${projectNormalizedUrl}/` : projectNormalizedUrl;
  return normalizePercentEncoding(withPath);
}

/** Lowercase hex sha-256 of the UTF-8 normalized URL. */
export async function urlHash(normalizedUrl: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(normalizedUrl));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}
