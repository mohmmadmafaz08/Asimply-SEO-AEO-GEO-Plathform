// Local, controlled integration for M4.5b link verification. Not an Edge Function (the folder starts
// with "_", so it is never deployed).
//
// Real: the site-crawl worker (runSiteCrawl), the Supabase store against the LOCAL database, and
// Inngest Dev Server durable execution (step memoization, sleeps, retries after a thrown step).
// Injected: the page provider (fixture), the own fetcher for robots/sitemaps/source (fixture) and
// the status fetcher (scripted answers per scenario). Production wiring and its SSRF safeguards
// (functions.ts, fetchResponseHead) are not changed or bypassed; this harness never opens a
// connection to a website. Zero Firecrawl requests.
//
// Run (see docs/testing/link-verification-integration.md):
//   inngest dev -u http://127.0.0.1:8945/api/inngest --no-discovery
//   deno run -A --config supabase/functions/inngest/deno.json supabase/functions/_integration/link-replay.ts
import { Inngest } from 'npm:inngest@4.27.0';
import { serve } from 'npm:inngest@4.27.0/edge';
import { buildPageRecord } from '../_shared/crawl/page-builder.ts';
import { createSupabaseSiteCrawlStore } from '../_shared/crawl/site-supabase-store.ts';
import { runSiteCrawl, type SiteStepRunner, type SiteWorkerDeps } from '../_shared/crawl/site-worker.ts';
import type { CrawlFetcher } from '../_shared/crawl/config.ts';
import { getServiceSupabase } from '../_shared/supabase.ts';
import { runScenarios } from './link-driver.ts';
import { type Answer, type FixturePage, type Scenario, SCENARIOS } from './link-scenarios.ts';

const PORT = 8945;
const PROJECT = Deno.env.get('LINK_HARNESS_PROJECT') ?? 'e31d67be-7c89-468f-a97c-7eeefba15a3b';
const ACTOR = Deno.env.get('LINK_HARNESS_ACTOR') ?? 'e2e_local_owner';

const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(supabaseUrl)) {
  throw new Error('This harness writes test runs and only runs against the local Supabase stack');
}

type RunState = { sends: Array<{ key: string; at: number }>; counts: Map<string, number>; crashed: boolean };
const states = new Map<string, RunState>();
const stateFor = (runId: string): RunState => {
  if (!states.has(runId)) states.set(runId, { sends: [], counts: new Map(), crashed: false });
  return states.get(runId)!;
};

const SITE = 'https://mafazstudios.netlify.app';

function pageHtml(page: FixturePage): string {
  const head = [`<title>${page.title ?? 'Link harness'}</title>`,
    page.canonical ? `<link rel="canonical" href="${SITE}${page.canonical}">` : '',
    ...(page.hreflang ?? []).map((alt) => `<link rel="alternate" hreflang="${alt.lang}" href="${SITE}${alt.path}">`)].join('');
  const links = (page.links ?? []).map((path) => `<li><a href="${path}">${path}</a></li>`).join('');
  return `<html lang="en"><head>${head}</head><body><main><h1>${page.title ?? 'Links'}</h1><p>${page.words ?? ''}</p><ul>${links}</ul></main></body></html>`;
}

/** The fixture page at a path: the scenario's pages, or (link-only scenarios) a home page listing the links. */
function fixturePage(scenario: Scenario, path: string): FixturePage | null {
  if (scenario.pages) return scenario.pages[path] ?? null;
  return path === '/' ? { links: scenario.links } : null;
}

function fixtureFetcher(scenario: Scenario): CrawlFetcher {
  return async (url) => {
    const path = new URL(url).pathname;
    const sitemap = scenario.sitemap
      ? `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${scenario.sitemap.map((p) => `<url><loc>${SITE}${p}</loc></url>`).join('')}</urlset>`
      : null;
    const page = fixturePage(scenario, path);
    const [status, type, body]: [number, string, string] = path === '/robots.txt' ? [200, 'text/plain', scenario.robots ?? 'User-agent: *\nAllow: /']
      : path === '/sitemap.xml' && sitemap ? [200, 'application/xml', sitemap]
      : page ? [page.status ?? 200, 'text/html; charset=utf-8', pageHtml(page)] : [404, 'text/html', ''];
    return { status, finalUrl: url, headers: new Headers({ 'content-type': type }), body: new TextEncoder().encode(body), redirectChain: [] };
  };
}

function answerFor(scenario: Scenario, state: RunState, method: string, path: string): Answer {
  const key = `${method} ${path}`;
  const configured = scenario.answers[key] ?? scenario.answers[path] ?? { status: 200 };
  const n = state.counts.get(key) ?? 0;
  state.counts.set(key, n + 1);
  return Array.isArray(configured) ? configured[Math.min(n, configured.length - 1)] : configured;
}

function deps(runId: string, scenario: Scenario): SiteWorkerDeps {
  const state = stateFor(runId);
  const base = createSupabaseSiteCrawlStore();
  const store = {
    ...base,
    async recordLinkCheck(...args: Parameters<typeof base.recordLinkCheck>) {
      await base.recordLinkCheck(...args);
      const outcome = args[4].observation.outcome;
      const crash = (scenario.crash === 'after_429_recorded' && outcome === 'rate_limited') || scenario.crash === 'after_first_record';
      if (crash && !state.crashed) {
        state.crashed = true;
        throw new Error(`injected crash after recording ${outcome}`);
      }
    },
  };
  return {
    store,
    createFetcher: () => fixtureFetcher(scenario),
    createStatusFetcher: () => async (url, method) => {
      const path = new URL(url).pathname;
      state.sends.push({ key: `${method} ${path}`, at: Date.now() });
      const answer = answerFor(scenario, state, method, path);
      return { status: answer.status, location: answer.location ?? null };
    },
    scrape: async (url) => {
      const page = fixturePage(scenario, new URL(url).pathname) ?? { status: 404, title: 'Not found' };
      return { httpStatus: page.status ?? 200, finalUrl: url, contentType: 'text/html; charset=utf-8', creditsUsed: null,
        markdown: page.words ?? 'Links', rawHtml: pageHtml(page) };
    },
    assertPublicDestination: async () => undefined,
    extract: buildPageRecord,
    now: () => Date.now(),
    pause: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  };
}

const inngest = new Inngest({ id: 'asimply-link-harness' });
const linkRun = inngest.createFunction(
  { id: 'link-harness-run', retries: 3, triggers: { event: 'harness/link.run' } },
  async ({ event, step, attempt, runId: inngestRunId }) => {
    const { runId, scenario } = event.data as { runId: string; scenario: string };
    const runner: SiteStepRunner = {
      run: <T>(id: string, fn: () => Promise<T>) => step.run(id, fn) as unknown as Promise<T>,
      sleep: async (id: string, ms: number) => {
        await step.sleep(id, ms);
      },
    };
    return runSiteCrawl({ runId, attempt, instanceId: inngestRunId }, runner, deps(runId, SCENARIOS[scenario]));
  },
);
Deno.serve({ port: PORT, hostname: '127.0.0.1' }, serve({ client: inngest, functions: [linkRun], servePath: '/api/inngest' }));

const failures = await runScenarios({ db: getServiceSupabase(), inngest, port: PORT, project: PROJECT, actor: ACTOR, states });
Deno.exit(failures === 0 ? 0 : 1);
