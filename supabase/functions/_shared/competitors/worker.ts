// One competitor analysis: the project's own verified site and each competitor are read one after another, in short steps
// (a retry repeats one page at most, and no step needs more CPU than an Edge Function has), changes are found against the previous readable snapshot, and the comparison is
// built from what is stored. Nothing here can write to a website; a competitor is only ever read.
import { z } from 'zod';
import { auditInputsSchema } from '../seo/insights/inputs.ts';
import { compareSnapshots } from './analysis/changes.ts';
import type { ChangeReport } from './analysis/changes.ts';
import { buildReport, type CompetitorReport } from './analysis/report.ts';
import type { AnalysisInputs, Opportunity } from './analysis/types.ts';
import { crawlCompetitor } from './crawl.ts';
import type { StepRunner } from './progress.ts';
import type { HopFetcher } from './fetch.ts';
import type { Clock } from './gate.ts';
import { competitorSnapshotSchema, type CompetitorSnapshot } from './snapshot.ts';
import { type CompetitorTarget, ownSiteTarget, parseCompetitorTarget } from './target.ts';

export interface CompetitorStore {
  start(runId: string): Promise<unknown>;
  previousSnapshot(runId: string, competitorId: string): Promise<unknown>;
  saveSnapshot(runId: string, competitorId: string | null, snapshot: CompetitorSnapshot, report: ChangeReport | null): Promise<{ stored: boolean; usable: boolean }>;
  finish(runId: string, reused: number, error: string | null): Promise<string | null>;
  begin(projectId: string): Promise<number>;
  inputs(projectId: string): Promise<unknown>;
  auditInputs(projectId: string): Promise<unknown>;
  saveReport(projectId: string, generation: number, runId: string | null, report: CompetitorReport, opportunities: Opportunity[]): Promise<boolean>;
}

export type CompetitorDeps = { store: CompetitorStore; fetcherFor(target: CompetitorTarget): HopFetcher; clock: Clock };

const planSchema = z.object({
  run_id: z.string().uuid(), project_id: z.string().uuid(), own_domain: z.string().min(1), offerings: z.array(z.string()).max(50),
  sites: z.array(z.object({ competitor_id: z.string().uuid().nullable(), domain: z.string(), url: z.string(), reuse: z.boolean() })).min(1).max(6),
}).nullable();
type Plan = NonNullable<z.infer<typeof planSchema>>;

/** A stored snapshot of another crawler version cannot be compared or analysed: it counts as not available. */
const storedSnapshot = z.unknown().transform((value): CompetitorSnapshot | null => {
  const parsed = competitorSnapshotSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
});

const inputsSchema = z.object({
  project: z.object({ domain: z.string(), name: z.string(), verified: z.boolean() }),
  business: z.object({ industry: z.string(), productsServices: z.array(z.string()), targetLocations: z.array(z.string()), targetAudience: z.string() }).nullable(),
  own: z.object({ snapshot: storedSnapshot, crawledAt: z.string().nullable() }).nullable(),
  competitors: z.array(z.object({ id: z.string().uuid(), domain: z.string(), name: z.string().nullable(), relevance: z.enum(['high', 'medium', 'low', 'unknown']),
    snapshot: storedSnapshot, crawledAt: z.string().nullable(), lastFailed: z.boolean().nullable().transform((value) => value ?? false) })),
  queries: z.array(z.string()), savedKeywords: z.array(z.string()), lastRunId: z.string().uuid().nullable(),
});

function targetOf(site: Plan['sites'][number], ownDomain: string): CompetitorTarget | null {
  if (site.competitor_id === null) return ownSiteTarget(site.url);
  const parsed = parseCompetitorTarget(site.url, { projectDomain: ownDomain });
  return parsed.ok ? parsed.target : null;
}

async function readSite(deps: CompetitorDeps, plan: Plan, site: Plan['sites'][number], steps: StepRunner): Promise<{ usable: boolean }> {
  const target = targetOf(site, plan.own_domain);
  if (!target) return { usable: false };
  const name = site.competitor_id ?? 'own';
  const crawled = await crawlCompetitor(target, { fetcher: deps.fetcherFor(target), clock: deps.clock, offerings: plan.offerings },
    { run: (id, fn) => steps.run(`${id}-${name}`, fn) });
  return steps.run(`save-${name}`, () => saveSite(deps, plan, site, competitorSnapshotSchema.parse(crawled)));
}

async function saveSite(deps: CompetitorDeps, plan: Plan, site: Plan['sites'][number], snapshot: CompetitorSnapshot): Promise<{ usable: boolean }> {
  const readable = snapshot.pages.some((page) => page.outcome === 'ok');
  const changes = site.competitor_id !== null && readable
    ? compareSnapshots(storedSnapshot.parse(await deps.store.previousSnapshot(plan.run_id, site.competitor_id)), snapshot) : null;
  return { usable: (await deps.store.saveSnapshot(plan.run_id, site.competitor_id, snapshot, changes)).usable };
}

/** Builds and stores the comparison from stored data only (no request to any website). */
export async function refreshReport(store: CompetitorStore, projectId: string, now: number): Promise<{ stored: boolean; opportunities: number }> {
  const generation = await store.begin(projectId);
  const raw = inputsSchema.parse(await store.inputs(projectId));
  const audit = auditInputsSchema.parse(await store.auditInputs(projectId));
  const inputs: AnalysisInputs = {
    project: raw.project, business: raw.business, own: raw.own ?? { snapshot: null, crawledAt: null }, competitors: raw.competitors,
    queries: raw.queries, savedKeywords: raw.savedKeywords,
    audit: audit.run ? { scope: audit.run.scope, finishedAt: audit.run.finished_at, pages: audit.pages } : null,
  };
  const { report, opportunities } = buildReport(inputs, now);
  return { stored: await store.saveReport(projectId, generation, raw.lastRunId, report, opportunities), opportunities: opportunities.length };
}

export async function runCompetitorAnalysis(runId: string, steps: StepRunner, deps: CompetitorDeps): Promise<{ status: string | null; read: number; reused: number }> {
  const plan = planSchema.parse(await steps.run('start', () => deps.store.start(runId)));
  if (!plan) return { status: null, read: 0, reused: 0 };
  let read = 0;
  for (const site of plan.sites.filter((item) => !item.reuse)) {
    const result = await readSite(deps, plan, site, steps);
    if (result.usable) read += 1;
  }
  const reused = plan.sites.filter((item) => item.reuse).length;
  if (read + reused > 0) await steps.run('compare', () => refreshReport(deps.store, plan.project_id, deps.clock.now()));
  return { status: await steps.run('finish', () => deps.store.finish(runId, reused, null)), read, reused };
}
