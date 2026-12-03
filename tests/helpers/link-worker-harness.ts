// Site-crawl harness for link verification tests: a fake clock shared by durable sleeps, in-step
// pauses and the store's now(); a scripted status fetcher that records when each request was sent.
import { runSiteCrawl, type SiteCrawlResult, type SiteWorkerDeps } from '../../supabase/functions/_shared/crawl/site-worker.ts';
import { OutboundError } from '../../supabase/functions/_shared/outbound.ts';
import { FakeSiteStore, FakeSteps, htmlPage, RUN_ID, website } from './site-crawl-fakes.ts';

export type Answer = { status: number; location?: string } | Error;
export const page = (path: string) => `https://example.com${path}`;

export type LinkSetup = {
  targets: string[];
  answers?: Record<string, Answer | Answer[]>;
  robots?: string;
  store?: FakeSiteStore;
  /** Clock advance per status request (ms). */
  perRequestMs?: number;
  /** Throws (a crash, not an HTTP error) before these request numbers (1-based) are sent. */
  crashBeforeSend?: number[];
  /** The worker stalls this long (ms) between authorization and writing, per request number (1-based). */
  stallBeforeWrite?: Record<number, number>;
  /**
   * Real wall clock and real sleeps, for concurrent executions: on the shared fake clock one execution's
   * sleep would also consume the other's time.
   */
  realTime?: boolean;
};

function harnessClock(realTime: boolean | undefined): { now: number } {
  if (!realTime) return { now: 1_000_000 };
  const clock = {} as { now: number };
  Object.defineProperty(clock, 'now', { get: () => Date.now(), set: () => undefined });
  return clock;
}

export function linkHarness(setup: LinkSetup) {
  const store = setup.store ?? new FakeSiteStore();
  store.linkTargets = setup.targets.map(page);
  const clock = harnessClock(setup.realTime);
  store.now = () => clock.now;
  const steps = new FakeSteps();
  steps.onSleep = (ms) => { clock.now += ms; };
  const site = website({ '/robots.txt': setup.robots ?? 'User-agent: *\nAllow: /' });
  const statusRequests: string[] = [];
  const sends: Array<{ key: string; at: number }> = [];
  const counts = new Map<string, number>();
  const scraped: string[] = [];
  let attempts = 0;
  const deps: SiteWorkerDeps = {
    store,
    createFetcher: () => site.fetcher,
    createStatusFetcher: () => async (url, method, options) => {
      attempts += 1;
      if (setup.crashBeforeSend?.includes(attempts)) throw new Error('worker crashed before sending');
      clock.now += setup.stallBeforeWrite?.[attempts] ?? 0;
      // Like fetchResponseHead: a request whose send window has closed is never written.
      if (options?.writeBy !== undefined && clock.now > options.writeBy) {
        throw new OutboundError('SEND_WINDOW_EXPIRED', 'The request was not sent in its window');
      }
      const key = `${method} ${new URL(url).pathname}`;
      statusRequests.push(key);
      sends.push({ key, at: clock.now });
      clock.now += setup.perRequestMs ?? 0;
      const configured = setup.answers?.[key] ?? setup.answers?.[new URL(url).pathname] ?? { status: 200 };
      const n = counts.get(key) ?? 0;
      counts.set(key, n + 1);
      const answer = Array.isArray(configured) ? configured[Math.min(n, configured.length - 1)] : configured;
      if (answer instanceof Error) throw answer;
      return { status: answer.status, location: answer.location ?? null };
    },
    scrape: async (url) => {
      scraped.push(url);
      return htmlPage(url);
    },
    assertPublicDestination: async () => undefined,
    extract: async ({ provider }) => ({ page: { final_url: provider.finalUrl, http_status: provider.httpStatus }, links: [] }),
    now: () => clock.now,
    pause: setup.realTime ? (ms) => new Promise((resolve) => setTimeout(resolve, ms)) : async (ms) => { clock.now += ms; },
  };
  return { store, steps, deps, statusRequests, sends, scraped, clock };
}

export type LinkHarness = ReturnType<typeof linkHarness>;

/** Re-invokes the worker like Inngest: memoized steps replay, a thrown step is retried at once. */
export async function driveLinks(h: LinkHarness): Promise<SiteCrawlResult> {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    try {
      return await runSiteCrawl({ runId: RUN_ID, attempt, instanceId: 'inngest-run-1' }, h.steps, h.deps);
    } catch {
      // A thrown step is retried with the next attempt; completed steps replay from the memo.
    }
  }
  throw new Error('retries exhausted');
}

export const linkCheck = (h: LinkHarness, path: string) => h.store.linkChecks.find((row) => row.url === page(path));

/** Smallest gap between consecutive status requests (ms); Infinity with fewer than two. */
export function smallestGap(h: LinkHarness): number {
  let smallest = Infinity;
  for (let index = 1; index < h.sends.length; index += 1) smallest = Math.min(smallest, h.sends[index].at - h.sends[index - 1].at);
  return smallest;
}
