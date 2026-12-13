// Service-role data access for the wordpress Edge Function and the Inngest worker. Every query is scoped to the
// authorized project; every change goes through a database function that checks the actor's role and the task's
// allowed transitions itself. bytea values travel as PostgREST hex literals.
import { z } from 'zod';
import type { getServiceSupabase } from '../supabase.ts';
import { EXECUTION_COLUMNS, executionRowSchema } from './execution.ts';
import type { ConnectionRecord, ProjectRecord, Result, Role, TaskRecord, WpStore } from './records.ts';

const ok = <T>(value: T): Result<T> => ({ ok: true, value });
const err = (error: { code?: string } | null): Result<never> => ({ ok: false, code: error?.code ?? null });
const hexOf = (value: unknown) => (typeof value === 'string' ? value.replace(/^\\x/, '') : null);

export const TASK_COLUMNS = 'id,source,source_ref,title,action,rationale,evidence,page_display,page_key,priority,effort,horizon,dependencies,'
  + 'expected_outcome,verification_method,notes,status,completion_source,created_at,updated_at,status_changed_at,action_type';

const connectionSchema = z.object({ id: z.string().uuid(), status: z.enum(['active', 'reauth_required', 'disconnected']), site_url: z.string(),
  username: z.string().nullable(), secret_ciphertext: z.string().nullable(), secret_nonce: z.string().nullable(), key_version: z.number().nullable(),
  connector_version: z.string().nullable(), wp_version: z.string().nullable(), seo_plugin: z.enum(['yoast', 'rank_math', 'none']).nullable(),
  seo_plugin_version: z.string().nullable(), seo_plugin_supported: z.boolean(), checks: z.array(z.unknown()), last_checked_at: z.string().nullable(),
  connected_at: z.string().nullable(), last_error_code: z.string().nullable() });

export function createWpStore(db: ReturnType<typeof getServiceSupabase>): WpStore {
  const rpc = async (name: string, args: Record<string, unknown>): Promise<Result<unknown>> => {
    const { data, error } = await db.rpc(name, args);
    return error ? err(error) : ok(data);
  };
  return {
    loadProject: async (id: string): Promise<Result<ProjectRecord | null>> => {
      const { data, error } = await db.from('projects').select('id,organization_id,normalized_url,verification_status,archived').eq('id', id).maybeSingle();
      if (error) return err(error);
      const row = z.object({ id: z.string(), organization_id: z.string(), normalized_url: z.string(), verification_status: z.string(), archived: z.boolean() })
        .nullable().safeParse(data);
      if (!row.success) return err(null);
      return ok(row.data && { id: row.data.id, organizationId: row.data.organization_id, normalizedUrl: row.data.normalized_url,
        verificationStatus: row.data.verification_status, archived: row.data.archived });
    },
    loadRole: async (organizationId: string, subject: string): Promise<Result<Role | null>> => {
      const { data, error } = await db.from('organization_members').select('role').eq('organization_id', organizationId).eq('user_id', subject).maybeSingle();
      const row = z.object({ role: z.enum(['owner', 'admin', 'editor', 'viewer']) }).nullable().safeParse(data);
      return error || !row.success ? err(error) : ok(row.data?.role ?? null);
    },
    loadConnection: async (projectId: string): Promise<Result<ConnectionRecord | null>> => {
      const { data, error } = await db.from('wp_connections').select('id,status,site_url,username,secret_ciphertext,secret_nonce,key_version,'
        + 'connector_version,wp_version,seo_plugin,seo_plugin_version,seo_plugin_supported,checks,last_checked_at,connected_at,last_error_code')
        .eq('project_id', projectId).maybeSingle();
      if (error) return err(error);
      if (!data) return ok(null);
      const row = connectionSchema.safeParse(data);
      if (!row.success) return err(null);
      const r = row.data;
      return ok({ id: r.id, status: r.status, siteUrl: r.site_url, username: r.username, ciphertext: r.secret_ciphertext, nonce: r.secret_nonce,
        keyVersion: r.key_version, connectorVersion: r.connector_version, wpVersion: r.wp_version, seoPlugin: r.seo_plugin,
        seoPluginVersion: r.seo_plugin_version, seoPluginSupported: r.seo_plugin_supported, checks: r.checks, lastCheckedAt: r.last_checked_at,
        connectedAt: r.connected_at, lastErrorCode: r.last_error_code });
    },
    saveConnection: (projectId: string, connectionId: string, actor: string, payload: Record<string, unknown>,
      secret: { ciphertext: string; nonce: string; keyVersion: number }) =>
      rpc('wp_connection_save', { p_project_id: projectId, p_connection_id: connectionId, p_actor: actor, p_payload: payload,
        p_secret_ciphertext: secret.ciphertext, p_secret_nonce: secret.nonce, p_key_version: secret.keyVersion }),
    connectionChecked: (projectId: string, actor: string, payload: Record<string, unknown>, errorCode: string | null) =>
      rpc('wp_connection_checked', { p_project_id: projectId, p_actor: actor, p_payload: payload, p_error_code: errorCode }),
    requireReauth: (projectId: string, code: string) => rpc('wp_connection_require_reauth', { p_project_id: projectId, p_code: code }),
    disconnect: (projectId: string, actor: string) => rpc('wp_connection_disconnect', { p_project_id: projectId, p_actor: actor }),
    limits: (projectId: string) => rpc('wp_limits', { p_project_id: projectId }),
    loadTask: async (projectId: string, taskId: string): Promise<Result<TaskRecord | null>> => {
      const task = await db.from('seo_tasks').select(TASK_COLUMNS).eq('project_id', projectId).eq('id', taskId).maybeSingle();
      if (task.error) return err(task.error);
      if (!task.data) return ok(null);
      const row = task.data as unknown as Record<string, unknown>;
      const ex = await db.from('seo_task_executions').select(`${EXECUTION_COLUMNS},target_url`).eq('task_id', taskId).maybeSingle();
      if (ex.error) return err(ex.error);
      const parsed = ex.data ? executionRowSchema.extend({ target_url: z.string().nullable() }).safeParse(ex.data) : null;
      if (parsed && !parsed.success) return err(null);
      return ok({ row, status: String(row.status), completionSource: (row.completion_source ?? null) as string | null,
        actionType: (row.action_type ?? null) as string | null, pageKeyHex: hexOf(row.page_key),
        execution: parsed?.data ?? null, targetUrl: parsed?.data.target_url ?? null });
    },
    /** Pages of the latest finished audit, other than this one, whose title or meta description equals the value. */
    duplicateCount: async (projectId: string, field: 'title' | 'description', value: string, pageKeyHex: string | null): Promise<Result<number>> => {
      const run = await db.from('analysis_runs').select('id').eq('project_id', projectId).eq('status', 'succeeded')
        .order('finished_at', { ascending: false }).limit(1).maybeSingle();
      if (run.error) return err(run.error);
      if (!run.data) return ok(0);
      let query = db.from('analysis_pages').select('id', { count: 'exact', head: true }).eq('run_id', String(run.data.id))
        .eq(field === 'title' ? 'title' : 'meta_description', value);
      if (pageKeyHex) query = query.neq('url_key_hash', `\\x${pageKeyHex}`);
      const { count, error } = await query;
      return error ? err(error) : ok(count ?? 0);
    },
    propose: (taskId: string, projectId: string, actor: string, proposal: Record<string, unknown>) =>
      rpc('seo_action_propose', { p_task_id: taskId, p_project_id: projectId, p_actor: actor, p_proposal: proposal }),
    approve: (taskId: string, projectId: string, revision: number, actor: string) =>
      rpc('seo_action_approve', { p_task_id: taskId, p_project_id: projectId, p_revision: revision, p_actor: actor }),
    transition: (taskId: string, projectId: string, to: string, actor: string) =>
      rpc('seo_task_transition', { p_task_id: taskId, p_project_id: projectId, p_to: to, p_actor: actor }),
    begin: (taskId: string, projectId: string, operation: 'apply' | 'rollback', revision: number | null, actor: string) =>
      rpc('seo_action_begin', { p_task_id: taskId, p_project_id: projectId, p_operation: operation, p_revision: revision, p_actor: actor }),
    rollbackRefused: (taskId: string, projectId: string, actor: string, details: Record<string, unknown>) =>
      rpc('seo_action_rollback_refused', { p_task_id: taskId, p_project_id: projectId, p_actor: actor, p_details: details }),
    verifyResult: (taskId: string, projectId: string, result: 'matched' | 'mismatch' | 'unavailable', details: Record<string, unknown>,
      nextCheckAt: string | null, actor: string) =>
      rpc('seo_action_verify_result', { p_task_id: taskId, p_project_id: projectId, p_result: result, p_details: details,
        p_next_check_at: nextCheckAt, p_actor: actor }),
    rollbackCheck: (taskId: string, projectId: string, details: Record<string, unknown>) =>
      rpc('seo_action_rollback_check', { p_task_id: taskId, p_project_id: projectId, p_details: details }),
    claimWrite: (operationKey: string) => rpc('wp_claim_write', { p_operation_key: operationKey }),
    finishWrite: (operationKey: string, outcome: 'applied' | 'conflict' | 'uncertain' | 'not_applied' | 'failed', details: Record<string, unknown>) =>
      rpc('wp_finish_write', { p_operation_key: operationKey, p_outcome: outcome, p_details: details }),
  };
}
