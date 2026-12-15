import { NonRetriableError } from 'npm:inngest@4.27.0';
import { z } from 'zod';
import { inngest } from '../_shared/inngest.ts';
import { competitorAnalysisEnabled } from '../_shared/competitors/enabled.ts';
import { COMPETITOR_ANALYSIS_EVENT, competitorAnalysisEvent } from '../_shared/competitors/events.ts';
import { createScheduledCompetitorRun, createSupabaseCompetitorStore, dueCompetitorProjects, liveCompetitorDeps } from '../_shared/competitors/supabase-store.ts';
import type { StepRunner } from '../_shared/competitors/progress.ts';
import { runCompetitorAnalysis } from '../_shared/competitors/worker.ts';

const eventDataSchema = z.object({ runId: z.string().uuid(), projectId: z.string().uuid() });
const enabled = () => competitorAnalysisEnabled((name) => Deno.env.get(name));

export const competitorAnalysis = inngest.createFunction(
  {
    id: 'competitor-analysis',
    name: 'Competitor analysis',
    triggers: { event: COMPETITOR_ANALYSIS_EVENT },
    // Per step. A step that lands on a worker already near its CPU limit is ended by the platform and simply runs again.
    retries: 3,
    // One analysis per project (also in the database) and two at a time overall: competitor sites are read slowly.
    concurrency: [{ key: 'event.data.projectId', limit: 1 }, { limit: 2 }],
    idempotency: 'event.data.runId',
    timeouts: { start: '30m', finish: '30m' },
    onFailure: async ({ event }) => {
      const data = eventDataSchema.safeParse(event.data.event.data);
      if (data.success) await createSupabaseCompetitorStore().finish(data.data.runId, 0, 'ANALYSIS_FAILED');
    },
  },
  async ({ event, step }) => {
    const data = eventDataSchema.safeParse(event.data);
    if (!data.success) throw new NonRetriableError('[INVALID_EVENT] The analysis event payload is invalid.');
    if (!enabled()) throw new NonRetriableError('[NOT_ENABLED] Competitor analysis is not enabled on this server.');
    // Step results are small plain JSON: the pages of one website travel between its steps, then stay in the database.
    const runner: StepRunner = { run: <T>(id: string, fn: () => Promise<T>) => step.run(id, fn) as unknown as Promise<T> };
    return runCompetitorAnalysis(data.data.runId, runner, liveCompetitorDeps());
  },
);

/** Projects examined per day (each also limited per project and organization in SQL). */
const SCHEDULE_BATCH = 10;

// Scheduled refresh: once a day, a run for each project whose weekly or monthly refresh is due. Off unless an editor
// turned it on for the project.
export const competitorSchedule = inngest.createFunction(
  { id: 'competitor-schedule', name: 'Scheduled competitor analysis', triggers: { cron: '23 5 * * *' }, retries: 1, concurrency: { limit: 1 } },
  async ({ step }) => {
    if (!enabled()) return { due: 0, scheduled: 0 };
    const due = await step.run('due-projects', () => dueCompetitorProjects(SCHEDULE_BATCH));
    const runs: { runId: string; projectId: string }[] = [];
    for (const projectId of due) {
      const runId = await step.run(`create-run-${projectId}`, () => createScheduledCompetitorRun(projectId));
      if (runId) runs.push({ runId, projectId });
    }
    if (runs.length > 0) await step.sendEvent('dispatch-scheduled', runs.map((run) => competitorAnalysisEvent(run.runId, run.projectId)));
    return { due: due.length, scheduled: runs.length };
  },
);
