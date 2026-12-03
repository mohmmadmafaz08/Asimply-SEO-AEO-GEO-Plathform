import type { CrawlFetcher } from './config.ts';
import type { StatusFetch } from './links/types.ts';
import type { ExtractPage } from './page-builder.ts';
import type { ScrapePage } from './provider.ts';
import type { CrawlScope } from './scope.ts';
import type { SiteCrawlStore } from './site-store.ts';

export type SiteWorkerDeps = {
  store: SiteCrawlStore;
  /** Own pinned fetcher (robots.txt, sitemaps, server source), validating every destination against the scope. */
  createFetcher: (scope: CrawlScope) => CrawlFetcher;
  /** Own pinned status requests for link checks (one request, headers only, no redirects followed). */
  createStatusFetcher: (scope: CrawlScope) => StatusFetch;
  scrape: ScrapePage;
  /** Resolves the host and throws OutboundError unless every address is public. */
  assertPublicDestination: (url: string) => Promise<void>;
  extract: ExtractPage;
  now: () => number;
  /** In-step wait (sitemap and source politeness); between pages the coordinator uses durable sleeps. */
  pause: (ms: number) => Promise<void>;
};

/** Time one discovery step may spend on sitemaps (an Edge Function invocation is wall-clock bounded). */
export const DISCOVERY_SITEMAP_BUDGET_MS = 90_000;
