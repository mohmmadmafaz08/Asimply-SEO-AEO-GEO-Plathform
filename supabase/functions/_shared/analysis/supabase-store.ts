import { z } from 'npm:zod@4.6.7';
import { getServiceSupabase } from '../supabase.ts';
import type { Finding } from './rules.ts';
import type { PageSnapshot } from './snapshot.ts';
import { type AnalysisStore, type DispatchRow, RunFinishedError } from './store.ts';

type DbError = { code?: string | null; message: string } | null;

function check(error: DbError, operation: string): void {
  if (!error) return;
  if (error.code === 'AT002') throw new RunFinishedError(error.message);
  throw new Error(`${operation} failed: ${error.code ?? 'unknown'} ${error.message}`.slice(0, 300));
}

const targetSchema = z.object({
  id: z.string().uuid(),
  project_id: z.string().uuid(),
  organization_id: z.string().uuid(),
  projects: z.object({
    domain: z.string(),
    normalized_url: z.string(),
    verification_status: z.string(),
    verified_at: z.string().nullable(),
    archived: z.boolean(),
  }),
});

const pageSchema = z.object({
  id: z.string().uuid(),
  final_url: z.string().nullable(),
  http_status: z.number().int().nullable(),
  title: z.string().nullable(),
  meta_description: z.string().nullable(),
  headings: z.array(z.object({ level: z.number().int().min(1).max(6), text: z.string() })),
  internal_link_count: z.number().int(),
  external_link_count: z.number().int(),
  word_count: z.number().int(),
});

const dispatchSchema = z.array(z.object({
  outbox_id: z.string().uuid(),
  run_id: z.string().uuid(),
  project_id: z.string().uuid(),
  event_name: z.string(),
  event_id: z.string(),
  attempts: z.number().int(),
}));

export function createSupabaseAnalysisStore(): AnalysisStore {
  let client: ReturnType<typeof getServiceSupabase> | undefined;
  const db = () => (client ??= getServiceSupabase());

  return {
    async transition(runId, status, stage, errorCode, errorMessage) {
      const { error } = await db().rpc('transition_analysis_run', {
        p_run_id: runId,
        p_status: status,
        p_stage: stage,
        p_error_code: errorCode ?? null,
        p_error_message: errorMessage ?? null,
      });
      check(error, 'transition_analysis_run');
    },
    async loadTarget(runId) {
      const { data, error } = await db()
        .from('analysis_runs')
        .select('id,project_id,organization_id,projects!inner(domain,normalized_url,verification_status,verified_at,archived)')
        .eq('id', runId)
        .single();
      check(error, 'load analysis target');
      const row = targetSchema.parse(data);
      return {
        runId: row.id,
        projectId: row.project_id,
        organizationId: row.organization_id,
        domain: row.projects.domain,
        normalizedUrl: row.projects.normalized_url,
        verified: row.projects.verification_status === 'verified' && row.projects.verified_at !== null,
        archived: row.projects.archived,
      };
    },
    async findPage(runId, url) {
      const { data, error } = await db()
        .from('analysis_pages')
        .select('id,final_url,http_status,title,meta_description,headings,internal_link_count,external_link_count,word_count')
        .eq('run_id', runId)
        .eq('url', url)
        .maybeSingle();
      check(error, 'find analysis page');
      if (!data) return null;
      const { id, ...snapshot } = pageSchema.parse(data);
      return { id, snapshot: snapshot satisfies PageSnapshot };
    },
    async savePage(runId, url, snapshot, creditsUsed, usageKey) {
      const { data, error } = await db().rpc('save_analysis_page', {
        p_run_id: runId,
        p_url: url,
        p_snapshot: snapshot,
        p_credits_used: creditsUsed,
        p_usage_key: usageKey,
      });
      check(error, 'save_analysis_page');
      return z.string().uuid().parse(data);
    },
    async recordFailedRequest(runId, usageKey) {
      const { error } = await db().rpc('record_provider_usage', {
        p_run_id: runId,
        p_provider: 'firecrawl',
        p_operation: 'scrape',
        p_request_count: 1,
        p_credits_used: null,
        p_outcome: 'failed',
        p_idempotency_key: usageKey,
      });
      check(error, 'record_provider_usage');
    },
    async replaceFindings(runId, pageId, findings: Finding[]) {
      const { data, error } = await db().rpc('replace_analysis_findings', {
        p_run_id: runId,
        p_page_id: pageId,
        p_findings: findings,
      });
      check(error, 'replace_analysis_findings');
      return z.number().int().parse(data);
    },
    async claimDispatches(runId) {
      const { data, error } = await db().rpc('claim_analysis_dispatches', {
        p_run_id: runId ?? null,
        p_limit: 20,
      });
      check(error, 'claim_analysis_dispatches');
      return dispatchSchema.parse(data ?? []).map((row): DispatchRow => ({
        outboxId: row.outbox_id,
        runId: row.run_id,
        projectId: row.project_id,
        eventName: row.event_name,
        eventId: row.event_id,
        attempts: row.attempts,
      }));
    },
    async settleDispatch(outboxId, sent, errorMessage) {
      const { error } = await db().rpc('settle_analysis_dispatch', {
        p_outbox_id: outboxId,
        p_sent: sent,
        p_error: errorMessage ?? null,
      });
      check(error, 'settle_analysis_dispatch');
    },
    async failStaleRuns() {
      const { data, error } = await db().rpc('fail_stale_analysis_runs', { p_project_id: null });
      check(error, 'fail_stale_analysis_runs');
      return z.number().int().parse(data ?? 0);
    },
  };
}
