// The write and verification procedures run by the Inngest worker (M6 §5, §6, §11). Everything that touches a site
// is inside a step. A write attempt is: claim (the database re-checks task, connection, approval, limits and spacing),
// re-check the approval digest here, send under the durable operation key, record the outcome. A replayed step re-sends
// the same key and the connector returns its first result, so a retry never writes twice. A request that may have
// reached WordPress without a definite answer is "uncertain", never "failed": the next attempt with the same key
// reconciles it (replayed → applied; still the old value → applied now; anything else → conflict).
import { z } from 'zod';
import { createConnectorClient, type WpError, type WpTransport } from './client.ts';
import { approvalDigest, sha256Hex } from './digest.ts';
import { decryptWpSecret } from './secret.ts';
import type { WpStore } from './records.ts';
import { checkDetails, comparable, nextCheckAt, observeField, type PageFetcher, VERIFY_DELAYS_MINUTES, verifyOutcome } from './verify.ts';
import { sameSite } from './checks.ts';

export type StepRunner = {
  run: <T>(id: string, fn: () => Promise<T>) => Promise<T>;
  sleep: (id: string, duration: string) => Promise<void>;
};

export type WorkerDeps = {
  store: Pick<WpStore, 'claimWrite' | 'finishWrite' | 'requireReauth' | 'loadTask' | 'verifyResult' | 'rollbackCheck'>;
  importKey: () => Promise<CryptoKey>;
  transport: WpTransport;
  /** A public-page fetcher restricted to the given site. */
  fetchPage: (siteUrl: string) => PageFetcher;
  now: () => number;
};

const hash = z.string().regex(/^[0-9a-f]{64}$/);
const claimSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('ready'), operation_key: z.string(), kind: z.enum(['apply', 'rollback']), task_id: z.string().uuid(),
    project_id: z.string().uuid(), connection_id: z.string().uuid(), site_url: z.string(), username: z.string(), secret_ciphertext: z.string(),
    secret_nonce: z.string(), key_version: z.number().int(), object_type: z.enum(['post', 'page']), object_id: z.coerce.number().int().positive(),
    field: z.enum(['title', 'description']), expected_hash: hash, new_value: z.string(), new_value_hash: hash, attempt: z.number().int(),
    approval: z.object({ digest: hash, revision: z.number().int(), approver: z.string(), before_hash: hash, proposed_value: z.string() }).nullable() }),
  z.object({ status: z.literal('finished'), state: z.string() }),
  z.object({ status: z.literal('stale') }),
  z.object({ status: z.literal('refused'), code: z.string() }),
]);
type ReadyClaim = Extract<z.infer<typeof claimSchema>, { status: 'ready' }>;

export type AttemptResult =
  | { kind: 'done'; outcome: 'applied' | 'conflict' | 'failed' | 'finished' | 'stale' | 'refused'; operation?: 'apply' | 'rollback'; code?: string }
  | { kind: 'retry'; uncertain: boolean; code: string };

const REFUSAL_MESSAGES: Record<string, string> = {
  WP_AUTH: 'WordPress no longer accepts the stored Application Password. Reconnect WordPress.',
  WP_NOT_CONNECTED: 'WordPress was disconnected before the change was sent.',
  WP_APPROVAL_INVALID: 'The approval no longer matches the task, so nothing was sent. Review and approve the value again.',
  WP_TOO_MANY_ATTEMPTS: 'The change was attempted too many times.',
};

/** Whether the claimed write is exactly what was approved (independently of the database's own check). */
async function approvalMatches(claim: ReadyClaim): Promise<boolean> {
  if (await sha256Hex(claim.new_value) !== claim.new_value_hash) return false;
  if (claim.kind === 'rollback') return true;
  const approval = claim.approval;
  if (!approval || approval.proposed_value !== claim.new_value || approval.before_hash !== claim.expected_hash) return false;
  const digest = await approvalDigest({ projectId: claim.project_id, connectionId: claim.connection_id, objectType: claim.object_type,
    objectId: claim.object_id, field: claim.field, beforeHash: approval.before_hash, proposedValue: approval.proposed_value,
    revision: approval.revision, approver: approval.approver });
  return digest === approval.digest;
}

async function finish(deps: WorkerDeps, key: string, outcome: Parameters<WpStore['finishWrite']>[1], details: Record<string, unknown>) {
  const done = await deps.store.finishWrite(key, outcome, details);
  // A failed bookkeeping call is retried by the step (the connector replays the write itself).
  if (!done.ok) throw new Error(`could not record the write outcome (${done.code ?? 'unknown'})`);
}

async function classify(deps: WorkerDeps, claim: ReadyClaim, error: WpError): Promise<AttemptResult> {
  const key = claim.operation_key;
  const base = { attempt: claim.attempt, http_status: error.httpStatus, code: error.code };
  if (error.code === 'WP_CHANGED') {
    // On a later attempt, a field that already holds the new value is this operation's own earlier write.
    if (claim.attempt > 1 && error.currentHash === claim.new_value_hash) {
      await finish(deps, key, 'applied', { attempt: claim.attempt, reconciled: true, applied_hash: claim.new_value_hash });
      return { kind: 'done', outcome: 'applied', operation: claim.kind };
    }
    await finish(deps, key, 'conflict', { ...base, code: 'WP_CONFLICT', expected_hash: claim.expected_hash, current_hash: error.currentHash ?? null });
    return { kind: 'done', outcome: 'conflict', operation: claim.kind };
  }
  if (error.requestSent) {
    await finish(deps, key, 'uncertain', base);
    return { kind: 'retry', uncertain: true, code: error.code };
  }
  if (error.code === 'WP_LOCKED' || error.code === 'WP_UNREACHABLE' || error.code === 'WP_TIMEOUT') {
    return { kind: 'retry', uncertain: false, code: error.code };
  }
  if (error.code === 'WP_AUTH') await deps.store.requireReauth(claim.project_id, 'WP_AUTH');
  await finish(deps, key, 'failed', { ...base, message: error.message });
  return { kind: 'done', outcome: 'failed', operation: claim.kind, code: error.code };
}

/** One attempt of a write. Throws only for database failures (the step is retried). */
export async function attemptWrite(deps: WorkerDeps, key: string): Promise<AttemptResult> {
  const claimed = await deps.store.claimWrite(key);
  if (!claimed.ok) throw new Error(`could not claim the write (${claimed.code ?? 'unknown'})`);
  const parsed = claimSchema.safeParse(claimed.value);
  if (!parsed.success) throw new Error('the write claim has an unexpected shape');
  const claim = parsed.data;
  if (claim.status === 'finished' || claim.status === 'stale') return { kind: 'done', outcome: claim.status };
  if (claim.status === 'refused') {
    await finish(deps, key, 'failed', { code: claim.code, message: REFUSAL_MESSAGES[claim.code] ?? 'The write was refused.' });
    return { kind: 'done', outcome: 'refused', code: claim.code };
  }
  if (!await approvalMatches(claim)) {
    await finish(deps, key, 'failed', { code: 'WP_APPROVAL_INVALID', message: REFUSAL_MESSAGES.WP_APPROVAL_INVALID });
    return { kind: 'done', outcome: 'refused', code: 'WP_APPROVAL_INVALID' };
  }
  let password: string;
  try {
    password = await decryptWpSecret(await deps.importKey(), { ciphertext: claim.secret_ciphertext, nonce: claim.secret_nonce,
      keyVersion: claim.key_version }, claim.connection_id, claim.project_id);
  } catch {
    await finish(deps, key, 'failed', { code: 'WP_SECRET_UNREADABLE', message: 'The stored Application Password could not be decrypted. Reconnect WordPress.' });
    return { kind: 'done', outcome: 'failed', code: 'WP_SECRET_UNREADABLE' };
  }
  const client = createConnectorClient(deps.transport, { siteUrl: claim.site_url, username: claim.username, password });
  const result = await client.writeSeo({ object: { type: claim.object_type, id: claim.object_id }, field: claim.field,
    expectedHash: claim.expected_hash, newValue: claim.new_value, operationKey: key });
  if (!result.ok) return classify(deps, claim, result.error);
  await finish(deps, key, 'applied', { attempt: claim.attempt, replayed: result.value.replayed, applied_hash: result.value.hash });
  return { kind: 'done', outcome: 'applied', operation: claim.kind };
}

const BACKOFF = ['10s', '1m', '5m', '15m'] as const;
export const MAX_WRITE_ATTEMPTS = BACKOFF.length + 1;

/** All attempts of one write operation, with backoff between them. */
export async function runWrite(deps: WorkerDeps, step: StepRunner, key: string): Promise<AttemptResult> {
  let last: AttemptResult | null = null;
  for (let attempt = 1; attempt <= MAX_WRITE_ATTEMPTS; attempt += 1) {
    last = await step.run(`write-${attempt}`, () => attemptWrite(deps, key));
    if (last.kind === 'done') return last;
    if (attempt < MAX_WRITE_ATTEMPTS) await step.sleep(`wait-${attempt}`, BACKOFF[attempt - 1]);
  }
  const uncertain = last?.kind === 'retry' && last.uncertain;
  // An uncertain write stays uncertain (the database refuses to mark it failed); "Check again" reconciles it later.
  await step.run('give-up', () => finish(deps, key, 'failed', { code: uncertain ? 'WP_UNCERTAIN' : 'WP_UNREACHABLE',
    message: uncertain ? 'WordPress did not confirm the change. Use "Check again" to reconcile it.' : 'WordPress could not be reached; nothing was changed.' }));
  return { kind: 'done', outcome: 'failed', code: uncertain ? 'WP_UNCERTAIN' : 'WP_UNREACHABLE' };
}

export type CheckResult = 'verified' | 'continue' | 'stopped';

/** One check of the public page of an applied task. actor: 'asimply' (scheduled) or the user ("Check again"). */
export async function checkOnce(deps: WorkerDeps, input: { taskId: string; projectId: string; appliedAt: string | null; actor: string;
  siteUrl: string }): Promise<CheckResult> {
  const loaded = await deps.store.loadTask(input.projectId, input.taskId);
  if (!loaded.ok) throw new Error('could not load the task');
  const task = loaded.value;
  const ex = task?.execution;
  if (!task || !ex || task.status !== 'applied' || ex.proposed_value === null || !task.targetUrl) return 'stopped';
  if (input.appliedAt !== null && ex.applied_at !== input.appliedAt) return 'stopped';
  const attempt = ex.verify_attempts + 1;
  const observation = sameSite(task.targetUrl, input.siteUrl)
    ? await observeField(deps.fetchPage(input.siteUrl), task.targetUrl, ex.field)
    : { status: 'unavailable' as const, code: 'OFF_SITE', httpStatus: null };
  const outcome = verifyOutcome(ex.proposed_value, observation);
  const next = input.actor === 'asimply' ? nextCheckAt(attempt, deps.now()) : ex.next_check_at;
  const recorded = await deps.store.verifyResult(input.taskId, input.projectId, outcome, checkDetails(observation, attempt, outcome),
    outcome === 'matched' ? null : next, input.actor);
  if (!recorded.ok) throw new Error(`could not record the check (${recorded.code ?? 'unknown'})`);
  return outcome === 'matched' ? 'verified' : 'continue';
}

/** The scheduled checks after an apply: immediately, then after 1, 5, 30 and 120 minutes, until one matches. */
export async function runVerify(deps: WorkerDeps, step: StepRunner, input: { taskId: string; projectId: string; appliedAt: string;
  siteUrl: string }): Promise<CheckResult> {
  for (let index = 0; index <= VERIFY_DELAYS_MINUTES.length; index += 1) {
    if (index > 0) await step.sleep(`wait-${index}`, `${VERIFY_DELAYS_MINUTES[index - 1]}m`);
    const result = await step.run(`check-${index + 1}`, () => checkOnce(deps, { ...input, actor: 'asimply' }));
    if (result !== 'continue') return result;
  }
  return 'continue';
}

/** After a rollback: one observation of the public page, recorded in the history. */
export async function observeRollback(deps: WorkerDeps, input: { taskId: string; projectId: string; siteUrl: string }): Promise<void> {
  const loaded = await deps.store.loadTask(input.projectId, input.taskId);
  if (!loaded.ok) throw new Error('could not load the task');
  const task = loaded.value;
  const ex = task?.execution;
  if (!task || !ex || task.status !== 'rolled_back' || !task.targetUrl || !sameSite(task.targetUrl, input.siteUrl)) return;
  const observation = await observeField(deps.fetchPage(input.siteUrl), task.targetUrl, ex.field);
  // An empty previous value means the SEO plugin's own default was restored; the page then shows that default.
  const restored = observation.status === 'observed' && ex.before_value ? comparable(observation.value ?? '') === comparable(ex.before_value) : null;
  const details = observation.status === 'observed'
    ? { outcome: 'observed', http_status: observation.httpStatus, observed_value: (observation.value ?? '').slice(0, 300), matched: restored }
    : { outcome: 'unavailable', http_status: observation.httpStatus, code: observation.code };
  const recorded = await deps.store.rollbackCheck(input.taskId, input.projectId, details);
  if (!recorded.ok) throw new Error('could not record the rollback check');
}
