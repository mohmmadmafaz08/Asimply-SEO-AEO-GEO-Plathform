// The WordPress data-access contract: records and the store interface used by the wordpress Edge Function and the
// Inngest worker. The Supabase implementation is store.ts; this module has no runtime dependencies, so unit tests
// (Node) type-check against it without the Deno Supabase client.
import type { ExecutionRow } from './execution.ts';

export type Result<T> = { ok: true; value: T } | { ok: false; code: string | null };

export type Role = 'owner' | 'admin' | 'editor' | 'viewer';
export type ProjectRecord = { id: string; organizationId: string; normalizedUrl: string; verificationStatus: string; archived: boolean };

export type ConnectionRecord = {
  id: string; status: 'active' | 'reauth_required' | 'disconnected'; siteUrl: string; username: string | null; ciphertext: string | null;
  nonce: string | null; keyVersion: number | null; connectorVersion: string | null; wpVersion: string | null; seoPlugin: 'yoast' | 'rank_math' | 'none' | null;
  seoPluginVersion: string | null; seoPluginSupported: boolean; checks: unknown[]; lastCheckedAt: string | null; connectedAt: string | null;
  lastErrorCode: string | null;
};

export type TaskRecord = { row: Record<string, unknown>; status: string; completionSource: string | null; actionType: string | null;
  pageKeyHex: string | null; execution: ExecutionRow | null; targetUrl: string | null };

export type WriteOutcome = 'applied' | 'conflict' | 'uncertain' | 'not_applied' | 'failed';
export type CheckOutcome = 'matched' | 'mismatch' | 'unavailable';
type Details = Record<string, unknown>;

export interface WpStore {
  loadProject(id: string): Promise<Result<ProjectRecord | null>>;
  loadRole(organizationId: string, subject: string): Promise<Result<Role | null>>;
  loadConnection(projectId: string): Promise<Result<ConnectionRecord | null>>;
  saveConnection(projectId: string, connectionId: string, actor: string, payload: Details,
    secret: { ciphertext: string; nonce: string; keyVersion: number }): Promise<Result<unknown>>;
  connectionChecked(projectId: string, actor: string, payload: Details, errorCode: string | null): Promise<Result<unknown>>;
  requireReauth(projectId: string, code: string): Promise<Result<unknown>>;
  disconnect(projectId: string, actor: string): Promise<Result<unknown>>;
  limits(projectId: string): Promise<Result<unknown>>;
  loadTask(projectId: string, taskId: string): Promise<Result<TaskRecord | null>>;
  /** Pages of the latest finished audit, other than this one, whose title or meta description equals the value. */
  duplicateCount(projectId: string, field: 'title' | 'description', value: string, pageKeyHex: string | null): Promise<Result<number>>;
  propose(taskId: string, projectId: string, actor: string, proposal: Details): Promise<Result<unknown>>;
  approve(taskId: string, projectId: string, revision: number, actor: string): Promise<Result<unknown>>;
  transition(taskId: string, projectId: string, to: string, actor: string): Promise<Result<unknown>>;
  begin(taskId: string, projectId: string, operation: 'apply' | 'rollback', revision: number | null, actor: string): Promise<Result<unknown>>;
  rollbackRefused(taskId: string, projectId: string, actor: string, details: Details): Promise<Result<unknown>>;
  verifyResult(taskId: string, projectId: string, result: CheckOutcome, details: Details, nextCheckAt: string | null, actor: string): Promise<Result<unknown>>;
  rollbackCheck(taskId: string, projectId: string, details: Details): Promise<Result<unknown>>;
  claimWrite(operationKey: string): Promise<Result<unknown>>;
  finishWrite(operationKey: string, outcome: WriteOutcome, details: Details): Promise<Result<unknown>>;
}

const hexOf = (value: unknown) => (typeof value === 'string' ? value.replace(/^\\x/, '') : null);

/** The task in the API's shape (seo-ai `tasks`), without its execution view: page_key as hex. */
export function apiTaskRow(row: Record<string, unknown>): Record<string, unknown> {
  const { page_key, ...rest } = row;
  return { ...rest, page_key_hex: hexOf(page_key) };
}
