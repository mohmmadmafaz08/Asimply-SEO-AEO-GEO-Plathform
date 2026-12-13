import { NonRetriableError } from 'npm:inngest@4.27.0';
import { inngest } from '../_shared/inngest.ts';
import { importTokenKey } from '../_shared/seo/token-crypto.ts';
import { getServiceSupabase } from '../_shared/supabase.ts';
import { siteUrlOf } from '../_shared/wordpress/checks.ts';
import { verifyEventSchema, WP_VERIFY_EVENT, WP_WRITE_EVENT, wpVerifyEvent, writeEventSchema } from '../_shared/wordpress/events.ts';
import { createWpStore } from '../_shared/wordpress/store.ts';
import { createPageFetcher, createWpTransport, wpLocalTestEnabled } from '../_shared/wordpress/transport.ts';
import { observeRollback, runVerify, runWrite, type StepRunner, type WorkerDeps } from '../_shared/wordpress/worker.ts';

const env = (name: string) => Deno.env.get(name);

function workerDeps(siteUrl: string): WorkerDeps {
  const localTest = wpLocalTestEnabled(env);
  return {
    store: createWpStore(getServiceSupabase()),
    importKey: () => importTokenKey(env('INTEGRATION_ENCRYPTION_KEY')),
    transport: createWpTransport(siteUrl, localTest),
    fetchPage: (site) => createPageFetcher(site, localTest),
    now: () => Date.now(),
  };
}

async function projectSite(projectId: string): Promise<string> {
  const project = await createWpStore(getServiceSupabase()).loadProject(projectId);
  if (!project.ok) throw new Error('could not load the project');
  const site = project.value ? siteUrlOf(project.value.normalizedUrl) : null;
  if (!site) throw new NonRetriableError('[WP_SITE_UNKNOWN] The project has no usable site address.');
  return site;
}

type Step = { run: (id: string, fn: () => Promise<unknown>) => Promise<unknown>; sleep: (id: string, duration: string) => Promise<unknown> };
const runner = (step: Step): StepRunner => ({
  run: <T>(id: string, fn: () => Promise<T>) => step.run(id, fn) as Promise<T>,
  sleep: async (id: string, duration: string) => {
    await step.sleep(id, duration);
  },
});

/**
 * Applies or rolls back one approved change (M6 §5). One write per project at a time; the database claim and the
 * connector's operation key make every attempt idempotent, so the same event may be delivered again ("Check again"
 * reconciles an uncertain write that way). A worker failure never marks an uncertain write as failed.
 */
export const wpWrite = inngest.createFunction(
  {
    id: 'wp-write',
    name: 'WordPress change',
    triggers: { event: WP_WRITE_EVENT },
    retries: 3,
    concurrency: [{ key: 'event.data.projectId', limit: 1 }, { limit: 5 }],
    timeouts: { start: '1h', finish: '2h' },
    onFailure: async ({ event }) => {
      const data = writeEventSchema.safeParse(event.data.event.data);
      if (!data.success) return;
      await createWpStore(getServiceSupabase()).finishWrite(data.data.operationKey, 'failed',
        { code: 'WP_WORKER_FAILED', message: 'The background job failed; nothing more was sent.' });
    },
  },
  async ({ event, step }) => {
    const data = writeEventSchema.safeParse(event.data);
    if (!data.success) throw new NonRetriableError('[INVALID_EVENT] The WordPress write event payload is invalid.');
    const site = await step.run('site', () => projectSite(data.data.projectId));
    const deps = workerDeps(site);
    const result = await runWrite(deps, runner(step as unknown as Step), data.data.operationKey);
    if (result.kind !== 'done' || result.outcome !== 'applied') return result;
    if (result.operation === 'rollback') {
      await step.run('observe-rollback', () => observeRollback(deps, { taskId: data.data.taskId, projectId: data.data.projectId, siteUrl: site }));
      return result;
    }
    const appliedAt = await step.run('applied-at', async () => {
      const task = await deps.store.loadTask(data.data.projectId, data.data.taskId);
      return task.ok ? task.value?.execution?.applied_at ?? null : null;
    });
    if (appliedAt) {
      await step.sendEvent('verify', wpVerifyEvent({ taskId: data.data.taskId, projectId: data.data.projectId, appliedAt }));
    }
    return result;
  },
);

/** Checks the public page after an apply: immediately, then after 1, 5, 30 and 120 minutes, until it shows the value. */
export const wpVerify = inngest.createFunction(
  {
    id: 'wp-verify',
    name: 'WordPress change verification',
    triggers: { event: WP_VERIFY_EVENT },
    retries: 2,
    concurrency: [{ key: 'event.data.projectId', limit: 2 }],
    idempotency: 'event.data.taskId + "-" + event.data.appliedAt',
    timeouts: { start: '1h', finish: '4h' },
  },
  async ({ event, step }) => {
    const data = verifyEventSchema.safeParse(event.data);
    if (!data.success) throw new NonRetriableError('[INVALID_EVENT] The WordPress verification event payload is invalid.');
    const site = await step.run('site', () => projectSite(data.data.projectId));
    return runVerify(workerDeps(site), runner(step as unknown as Step), { ...data.data, siteUrl: site });
  },
);
