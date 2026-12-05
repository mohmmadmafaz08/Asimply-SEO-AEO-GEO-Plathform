import { z } from 'zod';
import type { ApiResult } from '@/src/lib/types';
import { getSupabaseClient } from '@/src/lib/supabase/client';
import { apiErr, ok } from './client';
import { getFunctionErrorMessage } from './functionError';
import { uuidSchema } from './workspaceDataSchema';

export const runStatusSchema = z.enum(['queued', 'running', 'succeeded', 'failed']);
export const runStageSchema = z.enum(['queued', 'fetching', 'analysing', 'saving', 'completed', 'failed']);

export const runRowSchema = z.object({
  id: uuidSchema,
  scope: z.enum(['homepage', 'site']),
  page_limit: z.number().int().positive(),
  status: runStatusSchema,
  stage: runStageSchema,
  pages_done: z.number().int().nonnegative(),
  findings_count: z.number().int().nonnegative(),
  error_code: z.string().nullable(),
  error_message: z.string().nullable(),
  created_at: z.string(),
  started_at: z.string().nullable(),
  finished_at: z.string().nullable(),
});

export type AnalysisRun = {
  id: string;
  scope: 'homepage' | 'site';
  pageLimit: number;
  status: z.infer<typeof runStatusSchema>;
  stage: z.infer<typeof runStageSchema>;
  pagesDone: number;
  findingsCount: number;
  errorCode: string | null;
  errorMessage: string | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
};

export type AnalysisRunsSummary = {
  /** The queued or running run, if any. */
  active: AnalysisRun | null;
  /** The most recent successful run, shown separately from any active run. */
  latestSucceeded: AnalysisRun | null;
  /** The most recent run if it failed and nothing is running, so the user can retry. */
  latestFailed: AnalysisRun | null;
};

export const RUN_COLUMNS =
  'id,scope,page_limit,status,stage,pages_done,findings_count,error_code,error_message,created_at,started_at,finished_at';

export function mapRun(row: z.infer<typeof runRowSchema>): AnalysisRun {
  return {
    id: row.id,
    scope: row.scope,
    pageLimit: row.page_limit,
    status: row.status,
    stage: row.stage,
    pagesDone: row.pages_done,
    findingsCount: row.findings_count,
    errorCode: row.error_code,
    errorMessage: row.error_message,
    createdAt: row.created_at,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
  };
}

/** Splits runs (newest first) into the active run, the latest success and a newer failure. */
export function summarizeRuns(runs: AnalysisRun[]): AnalysisRunsSummary {
  const active = runs.find((run) => run.status === 'queued' || run.status === 'running') ?? null;
  const latestSucceeded = runs.find((run) => run.status === 'succeeded') ?? null;
  const latestFinished = runs.find((run) => run.status === 'succeeded' || run.status === 'failed') ?? null;
  return {
    active,
    latestSucceeded,
    latestFailed: !active && latestFinished?.status === 'failed' ? latestFinished : null,
  };
}

export async function getAnalysisRuns(projectId: string): Promise<ApiResult<AnalysisRunsSummary>> {
  const id = uuidSchema.safeParse(projectId);
  if (!id.success) return apiErr('INVALID_PROJECT_ID', 'The project ID is invalid.', false);
  try {
    const { data, error } = await getSupabaseClient()
      .from('analysis_runs')
      .select(RUN_COLUMNS)
      .eq('project_id', id.data)
      .order('created_at', { ascending: false })
      .limit(10);
    if (error) return apiErr('ANALYSIS_RUNS_LOAD_FAILED', error.message);
    const parsed = z.array(runRowSchema).safeParse(data ?? []);
    if (!parsed.success) return apiErr('INVALID_ANALYSIS_DATA', 'Supabase returned invalid analysis data.', false);
    return ok(summarizeRuns(parsed.data.map(mapRun)));
  } catch (error) {
    return apiErr('ANALYSIS_RUNS_LOAD_FAILED', error instanceof Error ? error.message : 'Could not load analysis runs.');
  }
}

const startResponseSchema = z.object({
  success: z.literal(true),
  created: z.boolean(),
  run: z.object({ id: uuidSchema, status: runStatusSchema, stage: runStageSchema, createdAt: z.string() }),
});

/** Creates an analysis run, or returns the project's active run if one exists. */
export async function startAnalysisRun(
  projectId: string, scope: AnalysisRun['scope'] = 'homepage',
): Promise<ApiResult<{ runId: string; created: boolean }>> {
  const id = uuidSchema.safeParse(projectId);
  if (!id.success) return apiErr('INVALID_PROJECT_ID', 'The project ID is invalid.', false);
  try {
    const { data, error } = await getSupabaseClient().functions.invoke('start-analysis', {
      // Full-site runs are accepted only where the server enables them (start-analysis).
      body: scope === 'site' ? { projectId: id.data, scope } : { projectId: id.data },
    });
    if (error) return apiErr('START_ANALYSIS_FAILED', await getFunctionErrorMessage(error));
    const parsed = startResponseSchema.safeParse(data);
    if (!parsed.success) {
      return apiErr('INVALID_START_ANALYSIS_RESPONSE', 'The analysis service returned an invalid response.', false);
    }
    return ok({ runId: parsed.data.run.id, created: parsed.data.created });
  } catch (error) {
    return apiErr('START_ANALYSIS_FAILED', error instanceof Error ? error.message : 'Could not start the analysis.');
  }
}
