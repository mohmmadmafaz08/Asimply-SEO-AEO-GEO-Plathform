import { isIP } from 'node:net';
import { OutboundError } from '../outbound.ts';
import { normalizeUrl, type NormalizeFailure } from './url-normalize.ts';

// Crawl scope: the verified host and its "www." twin, over http or https on default ports.
// Every discovered URL, sitemap URL and redirect target goes through this module.

export type ScopeDecision = 'eligible' | 'out_of_scope' | 'invalid' | 'non_html';
export type ScopeResult = {
  decision: ScopeDecision;
  url?: string;
  normalizedUrl?: string;
  reason?: NormalizeFailure | 'host' | 'port' | 'ip_literal' | 'extension';
};

export type CrawlScope = {
  hosts: ReadonlySet<string>;
  classify: (raw: string, base?: string) => ScopeResult;
  /** For outbound validateUrl: throws UNSAFE_DESTINATION when a URL leaves the scope. */
  assertFetchable: (url: URL) => void;
};

// Paths that are almost never HTML pages; fetching them would spend page budget for nothing.
const NON_HTML_EXTENSION = /\.(pdf|jpe?g|png|gif|webp|avif|svg|ico|bmp|tiff?|mp4|webm|mov|mp3|wav|ogg|zip|gz|tgz|rar|7z|dmg|exe|msi|apk|css|js|mjs|json|xml|rss|txt|csv|xlsx?|docx?|pptx?|woff2?|ttf|otf|eot)$/i;

function bareHost(hostname: string): string {
  return hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
}

function hostReason(url: URL, hosts: ReadonlySet<string>): ScopeResult['reason'] | null {
  const host = bareHost(url.hostname);
  if (isIP(host) !== 0) return 'ip_literal';
  if (!hosts.has(host)) return 'host';
  if (url.port !== '') return 'port';
  return null;
}

export function createCrawlScope(verifiedUrl: string): CrawlScope {
  const verified = new URL(verifiedUrl);
  if (verified.protocol !== 'http:' && verified.protocol !== 'https:') {
    throw new Error('The verified URL must use http or https');
  }
  const host = bareHost(verified.hostname);
  const twin = host.startsWith('www.') ? host.slice(4) : `www.${host}`;
  const hosts: ReadonlySet<string> = new Set([host, twin]);

  const classify = (raw: string, base?: string): ScopeResult => {
    const result = normalizeUrl(raw, base);
    if (!result.ok) return { decision: 'invalid', reason: result.reason };
    const parsed = new URL(result.url);
    const reason = hostReason(parsed, hosts);
    if (reason) return { decision: 'out_of_scope', url: result.url, normalizedUrl: result.normalizedUrl, reason };
    if (NON_HTML_EXTENSION.test(parsed.pathname)) {
      return { decision: 'non_html', url: result.url, normalizedUrl: result.normalizedUrl, reason: 'extension' };
    }
    return { decision: 'eligible', url: result.url, normalizedUrl: result.normalizedUrl };
  };

  const assertFetchable = (url: URL): void => {
    if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.username || url.password
      || hostReason(url, hosts) !== null) {
      throw new OutboundError('UNSAFE_DESTINATION', 'The URL is outside the verified website');
    }
  };

  return { hosts, classify, assertFetchable };
}
