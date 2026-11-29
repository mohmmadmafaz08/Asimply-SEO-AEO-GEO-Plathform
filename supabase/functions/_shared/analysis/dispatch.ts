import type { AnalysisStore } from './store.ts';

export const ANALYSIS_REQUESTED_EVENT = 'analysis/run.requested';

export type AnalysisRequestedEvent = {
  id: string;
  name: typeof ANALYSIS_REQUESTED_EVENT;
  data: { runId: string; projectId: string };
};

export type SendEvent = (event: AnalysisRequestedEvent) => Promise<unknown>;

export type DispatchSummary = { claimed: number; sent: number; failed: number };

function safeError(error: unknown): string {
  const message = error instanceof Error ? error.message : 'Unknown dispatch error';
  // Never persist keys or tokens that an SDK error might echo.
  return message.replace(/\b(signkey|key|token|bearer)[-_ :=]*[A-Za-z0-9._-]{8,}/gi, '$1 [redacted]').slice(0, 500);
}

/**
 * Sends due outbox rows to Inngest and records the outcome. The run row and its outbox
 * row were committed together, so a crash or a failed send here leaves the row pending
 * for the next reconciliation. Inngest ignores repeats of the same event ID.
 */
export async function dispatchPending(
  store: AnalysisStore,
  send: SendEvent,
  runId?: string,
): Promise<DispatchSummary> {
  const rows = await store.claimDispatches(runId);
  let sent = 0;
  let failed = 0;
  for (const row of rows) {
    try {
      await send({
        id: row.eventId,
        name: ANALYSIS_REQUESTED_EVENT,
        data: { runId: row.runId, projectId: row.projectId },
      });
      await store.settleDispatch(row.outboxId, true);
      sent += 1;
    } catch (error) {
      await store.settleDispatch(row.outboxId, false, safeError(error));
      failed += 1;
    }
  }
  return { claimed: rows.length, sent, failed };
}
