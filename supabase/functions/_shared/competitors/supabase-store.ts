// CompetitorStore on Supabase (service role). Every write goes through a service-only function that re-checks the run
// state, the competitor and the generation.
import { z } from 'zod';
import { createCrawlScope } from '../crawl/scope.ts';
import { getServiceSupabase } from '../supabase.ts';
import { createCompetitorHopFetcher } from './client.ts';
import type { CompetitorDeps, CompetitorStore } from './worker.ts';

async function call(name: string, args: Record<string, unknown>): Promise<unknown> {
  const { data, error } = await getServiceSupabase().rpc(name, args);
  // The database message names a rule, never page content.
  if (error) throw new Error(`${name} failed: ${error.code ?? 'unknown'} ${error.message}`.slice(0, 300));
  return data;
}

export function createSupabaseCompetitorStore(): CompetitorStore {
  return {
    start: (runId) => call('competitor_run_start', { p_run_id: runId }),
    previousSnapshot: (runId, competitorId) => call('competitor_previous_snapshot', { p_run_id: runId, p_competitor_id: competitorId }),
    async saveSnapshot(runId, competitorId, snapshot, report) {
      const { changes, ...comparison } = report ?? { changes: [] };
      const data = await call('competitor_snapshot_store', { p_run_id: runId, p_competitor_id: competitorId, p_snapshot: snapshot,
        p_comparison: report ? { ...comparison, changes: changes.length } : {}, p_changes: changes });
      return z.object({ stored: z.boolean(), usable: z.boolean() }).parse(data);
    },
    async finish(runId, reused, error) {
      return z.object({ status: z.string().nullable() }).parse(await call('competitor_run_finish', { p_run_id: runId, p_reused: reused, p_error: error })).status;
    },
    begin: async (projectId) => z.number().int().positive().parse(await call('seo_monitoring_begin', { p_project_id: projectId })),
    inputs: (projectId) => call('competitor_inputs', { p_project_id: projectId }),
    auditInputs: (projectId) => call('seo_audit_inputs', { p_project_id: projectId }),
    async saveReport(projectId, generation, runId, report, opportunities) {
      return z.object({ stored: z.boolean() }).parse(await call('competitor_report_store', { p_project_id: projectId, p_generation: generation, p_run_id: runId,
        p_report: report, p_opportunities: opportunities })).stored;
    },
  };
}

export function liveCompetitorDeps(): CompetitorDeps {
  return {
    store: createSupabaseCompetitorStore(),
    fetcherFor: (target) => createCompetitorHopFetcher(createCrawlScope(target.homepageUrls[0])),
    clock: { now: () => Date.now(), sleep: (ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)) },
  };
}

export async function dueCompetitorProjects(limit: number): Promise<string[]> {
  const rows = z.array(z.object({ project_id: z.string().uuid() })).parse(await call('competitor_due', { p_limit: limit }) ?? []);
  return rows.map((row) => row.project_id);
}

/** A scheduled run, or null when the project is no longer due (another run, the daily limit, verification lost). */
export async function createScheduledCompetitorRun(projectId: string): Promise<string | null> {
  const { data, error } = await getServiceSupabase().rpc('competitor_run_create', { p_project_id: projectId, p_trigger: 'scheduled', p_refresh: true, p_actor: null });
  if (error) {
    if (/^CP00[4-7]$/.test(error.code ?? '')) return null;
    throw new Error(`competitor_run_create failed: ${error.message}`.slice(0, 300));
  }
  const run = z.object({ id: z.string().uuid(), created: z.boolean() }).parse(data);
  return run.created ? run.id : null;
}

export const failStaleCompetitorRuns = async (): Promise<number> => z.number().int().parse(await call('competitor_fail_stale_runs', { p_minutes: 45 }) ?? 0);
