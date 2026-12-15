import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ChangeReport } from '../supabase/functions/_shared/competitors/analysis/changes.ts';
import type { CompetitorReport } from '../supabase/functions/_shared/competitors/analysis/report.ts';
import { competitorAnalysisEnabled } from '../supabase/functions/_shared/competitors/enabled.ts';
import type { CompetitorSnapshot } from '../supabase/functions/_shared/competitors/snapshot.ts';
import { type CompetitorDeps, type CompetitorStore, runCompetitorAnalysis } from '../supabase/functions/_shared/competitors/worker.ts';
import { BUSINESS, crawlScenario, OWN_DOMAIN, RIVAL_A, RIVAL_B, RIVAL_BLOCKED, scenarioSite } from './helpers/competitor-scenario.ts';
import { fakeSite, type FakeRoute, pageHtml } from './helpers/competitor-site.ts';

const RUN = '11111111-1111-4111-8111-111111111111';
const PROJECT = '22222222-2222-4222-8222-222222222222';
const A = '33333333-3333-4333-8333-333333333333';
const B = '44444444-4444-4444-8444-444444444444';
const NOW = Date.UTC(2026, 11, 2, 9);
type Site = { competitor_id: string | null; domain: string; url: string; reuse: boolean };
const site = (competitor_id: string | null, domain: string, reuse = false): Site => ({ competitor_id, domain, url: `https://${domain}/`, reuse });

/** An in-memory store that keeps what the SQL functions would keep. */
function harness(sites: Site[], options: { start?: unknown; previous?: Record<string, CompetitorSnapshot>; custom?: Record<string, Record<string, FakeRoute>>; version?: 1 | 2; stale?: boolean } = {}) {
  const saved = new Map<string, { snapshot: CompetitorSnapshot; report: ChangeReport | null }>();
  const reports: { generation: number; report: CompetitorReport; opportunities: unknown[] }[] = [];
  const steps: string[] = [];
  const requested: string[] = [];
  let finished: { reused: number; error: string | null } | null = null;
  let generation = 0;
  const store: CompetitorStore = {
    start: async () => (options.start === undefined ? { run_id: RUN, project_id: PROJECT, own_domain: OWN_DOMAIN, offerings: BUSINESS.productsServices, sites } : options.start),
    previousSnapshot: async (_run, id) => options.previous?.[id] ?? null,
    saveSnapshot: async (_run, id, snapshot, report) => {
      saved.set(id ?? 'own', { snapshot, report });
      return { stored: true, usable: snapshot.pages.some((page) => page.outcome === 'ok') };
    },
    finish: async (_run, reused, error) => { finished = { reused, error }; return 'succeeded'; },
    begin: async () => { generation += 1; return generation; },
    inputs: async () => ({
      project: { domain: OWN_DOMAIN, name: 'Harbour Pixel', verified: true }, business: BUSINESS,
      own: saved.has('own') ? { snapshot: saved.get('own')!.snapshot, crawledAt: new Date(NOW).toISOString() } : null,
      competitors: sites.filter((item) => item.competitor_id).map((item) => {
        const found = saved.get(item.competitor_id!)?.snapshot ?? options.previous?.[item.competitor_id!] ?? null;
        return { id: item.competitor_id, domain: item.domain, name: null, relevance: 'high', snapshot: found, crawledAt: found ? new Date(NOW).toISOString() : null, lastFailed: null };
      }),
      queries: [], savedKeywords: [], lastRunId: RUN,
    }),
    auditInputs: async () => ({ run: null, pages: [], findings: [] }),
    saveReport: async (_project, generationUsed, _run, report, opportunities) => {
      if (options.stale) return false;
      reports.push({ generation: generationUsed, report, opportunities });
      return true;
    },
  };
  const deps: CompetitorDeps = {
    store, clock: { now: () => NOW, sleep: async () => undefined },
    fetcherFor: (target) => {
      const fake = options.custom?.[target.domain] ? fakeSite(options.custom[target.domain], NOW) : scenarioSite(target.domain, options.version, NOW);
      return async (url, request) => { requested.push(url); return fake.fetcher(url, request); };
    },
  };
  const run = () => runCompetitorAnalysis(RUN, { run: async (id, fn) => { steps.push(id); return fn(); } }, deps);
  return { run, saved, reports, steps, requested, finished: () => finished };
}

test('each website is read in short steps of its own, then one comparison; the run ends with what was read and reused', async () => {
  const previous = { [B]: await crawlScenario(RIVAL_B) };
  const h = harness([site(null, OWN_DOMAIN), site(A, RIVAL_A), site(B, RIVAL_B, true)], { previous });
  assert.deepEqual(await h.run(), { status: 'succeeded', read: 2, reused: 1 });
  const of = (name: string) => h.steps.filter((id) => id.endsWith(`-${name}`)).map((id) => id.slice(0, -name.length - 1));
  assert.deepEqual(of('own'), ['home', 'sitemap', ...[1, 2, 3, 4].map((n) => `pages-${n}`), 'save']);
  assert.deepEqual(of(A), ['home', 'sitemap', ...[1, 2, 3, 4, 5, 6].map((n) => `pages-${n}`), 'save']);
  assert.deepEqual([h.steps[0], ...h.steps.slice(-2)], ['start', 'compare', 'finish']);
  assert.equal(new Set(h.steps).size, h.steps.length, 'every step has its own id');
  assert.ok(!h.requested.some((url) => url.includes(RIVAL_B)), 'a recent snapshot is reused without a request');
  assert.equal(h.saved.get(A)!.report?.reason, 'first_analysis');
  assert.equal(h.saved.get('own')!.report, null, 'the own website has no competitor changes');
  assert.equal(h.reports.length, 1);
  assert.ok(h.reports[0].opportunities.length > 0);
});

test('a duplicate delivery of a finished or cancelled run does nothing', async () => {
  const h = harness([site(null, OWN_DOMAIN)], { start: null });
  assert.deepEqual(await h.run(), { status: null, read: 0, reused: 0 });
  assert.deepEqual([h.requested.length, h.reports.length, h.finished()], [0, 0, null]);
});

test('changes are found against the previous readable snapshot; an unchanged website has none', async () => {
  const previous = { [A]: await crawlScenario(RIVAL_A) };
  const changed = harness([site(A, RIVAL_A)], { previous, version: 2 });
  await changed.run();
  const report = changed.saved.get(A)!.report!;
  assert.ok(report.comparable && report.changes.some((change) => change.kind === 'title'));
  const same = harness([site(A, RIVAL_A)], { previous });
  await same.run();
  assert.deepEqual([same.saved.get(A)!.report!.comparable, same.saved.get(A)!.report!.changes.length], [true, 0]);
});

test('a website that blocks crawlers is recorded, never read, and does not stop the others or claim changes', async () => {
  const h = harness([site(null, OWN_DOMAIN), site(A, RIVAL_BLOCKED), site(B, RIVAL_B)]);
  assert.deepEqual(await h.run(), { status: 'succeeded', read: 2, reused: 0 });
  assert.deepEqual(h.requested.filter((url) => url.includes(RIVAL_BLOCKED)), [`https://${RIVAL_BLOCKED}/robots.txt`]);
  assert.equal(h.saved.get(A)!.report, null);
  assert.equal(h.reports[0].report.sites.find((item) => item.id === A)!.pages_inspected, 0);
});

test('an unavailable website or a malformed sitemap leaves an honest partial result', async () => {
  const home = { body: pageHtml({ title: 'Rival', h1: 'Mobile app development' }) };
  const down = harness([site(A, RIVAL_A)], { custom: { [RIVAL_A]: { [`https://${RIVAL_A}/robots.txt`]: { error: 'WEBSITE_UNREACHABLE' }, [`http://${RIVAL_A}/robots.txt`]: { error: 'WEBSITE_UNREACHABLE' } } } });
  assert.deepEqual(await down.run(), { status: 'succeeded', read: 0, reused: 0 });
  assert.equal(down.reports.length, 0, 'nothing readable: the stored comparison is not replaced');
  assert.deepEqual(down.finished(), { reused: 0, error: null });
  const broken = harness([site(A, RIVAL_A)], { custom: { [RIVAL_A]: { [`https://${RIVAL_A}/`]: home, [`https://${RIVAL_A}/sitemap.xml`]: { body: '<urlset><url><loc>https://x', contentType: 'application/xml' } } } });
  assert.equal((await broken.run()).read, 1);
  const stored = broken.saved.get(A)!.snapshot;
  assert.equal(stored.pages.filter((page) => page.outcome === 'ok').length, 1, 'the homepage is still read');
  assert.equal(stored.sitemap.listed_complete, false, 'a broken list never proves that a page is missing');
});

test('a stale comparison is refused by the store and the run still ends', async () => {
  const h = harness([site(null, OWN_DOMAIN), site(A, RIVAL_A)], { stale: true });
  assert.equal((await h.run()).status, 'succeeded');
  assert.equal(h.reports.length, 0);
});

test('a planned address that is no longer allowed is not requested', async () => {
  const h = harness([{ competitor_id: A, domain: RIVAL_A, url: 'https://169.254.169.254/', reuse: false }, { competitor_id: B, domain: OWN_DOMAIN, url: `https://${OWN_DOMAIN}/`, reuse: false }]);
  assert.equal((await h.run()).read, 0);
  assert.deepEqual(h.requested, []);
});

test('reading competitor websites is on only for a local stack with the explicit switch', () => {
  const env = (values: Record<string, string>) => (name: string) => values[name];
  assert.equal(competitorAnalysisEnabled(env({ COMPETITOR_ANALYSIS: 'local', SUPABASE_URL: 'http://127.0.0.1:54321' })), true);
  assert.equal(competitorAnalysisEnabled(env({ COMPETITOR_ANALYSIS: 'local', SUPABASE_URL: 'https://project.supabase.co' })), false);
  assert.equal(competitorAnalysisEnabled(env({ SUPABASE_URL: 'http://127.0.0.1:54321' })), false);
});
