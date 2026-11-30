import type { RobotsSource } from './robots.ts';
import type { CrawlScope } from './scope.ts';
import { urlHash } from './url-normalize.ts';

// One status per discovered URL. Only decisions worth remembering become frontier rows:
// eligible (pending), robots-blocked and non-HTML (skipped with a reason), and out-of-scope
// URLs a sitemap listed. Invalid URLs and duplicates are counted by the caller, not stored.

export type DiscoveryStatus = 'eligible' | 'blocked' | 'duplicate' | 'out_of_scope' | 'invalid' | 'non_html';

export type DiscoveredUrl = {
  raw: string;
  status: DiscoveryStatus;
  url?: string;
  normalizedUrl?: string;
  urlHash?: string;
  reason?: string;
};

export type DiscoveryContext = {
  base?: string;
  scope: CrawlScope;
  robots: RobotsSource;
  /** Normalized URLs already known to this run; updated in place. */
  seen: Set<string>;
};

/** Shape accepted by public.enqueue_crawl_urls. */
export type FrontierEntry = {
  url: string;
  normalized_url: string;
  url_hash: string;
  source: 'sitemap' | 'link' | 'redirect';
  depth: number;
  skip_reason?: 'robots' | 'out_of_scope' | 'non_html' | 'duplicate_redirect';
  discovered_from_page_id?: string;
};

export async function classifyDiscovered(raws: string[], context: DiscoveryContext): Promise<DiscoveredUrl[]> {
  const results: DiscoveredUrl[] = [];
  for (const raw of raws) {
    const scoped = context.scope.classify(raw, context.base);
    if (scoped.decision === 'invalid' || !scoped.url || !scoped.normalizedUrl) {
      results.push({ raw, status: 'invalid', reason: scoped.reason });
      continue;
    }
    const known = { raw, url: scoped.url, normalizedUrl: scoped.normalizedUrl };
    if (context.seen.has(scoped.normalizedUrl)) {
      results.push({ ...known, status: 'duplicate' });
      continue;
    }
    context.seen.add(scoped.normalizedUrl);
    const hash = await urlHash(scoped.normalizedUrl);
    if (scoped.decision === 'out_of_scope' || scoped.decision === 'non_html') {
      results.push({ ...known, urlHash: hash, status: scoped.decision, reason: scoped.reason });
      continue;
    }
    const policy = await context.robots.policyFor(scoped.url);
    results.push({
      ...known,
      urlHash: hash,
      status: policy.isAllowed(scoped.url) ? 'eligible' : 'blocked',
      reason: policy.status === 'error' ? policy.errorCode : undefined,
    });
  }
  return results;
}

const SKIP_REASON: Partial<Record<DiscoveryStatus, FrontierEntry['skip_reason']>> = {
  blocked: 'robots',
  non_html: 'non_html',
  out_of_scope: 'out_of_scope',
};

export function toFrontierEntries(
  items: DiscoveredUrl[],
  options: { source: FrontierEntry['source']; depth: number; discoveredFromPageId?: string },
): FrontierEntry[] {
  return items.flatMap((item): FrontierEntry[] => {
    if (!item.url || !item.normalizedUrl || !item.urlHash) return [];
    if (item.status !== 'eligible' && !(item.status in SKIP_REASON)) return [];
    if (item.status === 'out_of_scope' && options.source !== 'sitemap') return [];
    const skipReason = SKIP_REASON[item.status];
    return [{
      url: item.url,
      normalized_url: item.normalizedUrl,
      url_hash: item.urlHash,
      source: options.source,
      depth: options.depth,
      ...(skipReason ? { skip_reason: skipReason } : {}),
      ...(options.discoveredFromPageId ? { discovered_from_page_id: options.discoveredFromPageId } : {}),
    }];
  });
}
