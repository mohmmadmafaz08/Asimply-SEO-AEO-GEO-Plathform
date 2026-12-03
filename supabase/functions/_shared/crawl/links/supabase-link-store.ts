import { z } from 'npm:zod@4.6.7';
import type { LinkCheckStore, RequestGate } from './types.ts';

// Service-role adapter for the M4.5b link-check functions. Responses are validated; the caller's
// rpc() maps AT002 (run finished or not verifying links) to RunFinishedError.

type Rpc = (name: string, args: Record<string, unknown>) => Promise<unknown>;

const observationOutcome = z.enum([
  'reachable', 'redirected', 'broken_candidate', 'access_restricted', 'rate_limited', 'temporarily_unreachable',
  'robots_blocked', 'out_of_scope', 'budget_skipped', 'unchecked', 'inconclusive',
]);
const claimSchema = z.array(z.object({
  id: z.number().int().positive(),
  url: z.string().regex(/^https?:\/\//).max(2048),
  observations: z.number().int().min(0).max(2),
  previous: observationOutcome.nullable(),
  previous_final_url: z.string().max(2048).nullable(),
}));
const count = z.number().int().min(0);
const statusSchema = z.object({
  pending: count, awaiting: count, confirm_in_ms: count.nullable(), stop: z.enum(['RATE_LIMITED', 'REQUEST_LIMIT']).nullable(),
});
const gateSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('send') }),
  z.object({ kind: z.literal('wait'), wait_ms: z.number().int().min(1).max(60_000) }),
  z.object({ kind: z.literal('budget') }),
  z.object({ kind: z.literal('stopped') }),
  z.object({ kind: z.literal('lost') }),
]);

export function supabaseLinkCheckStore(rpc: Rpc): LinkCheckStore {
  return {
    async planLinkChecks(runId, limit) {
      return count.parse(await rpc('plan_link_checks', { p_run_id: runId, p_limit: limit }));
    },
    async claimLinkCheck(runId, leaseKey) {
      const rows = claimSchema.parse(await rpc('claim_link_check', { p_run_id: runId, p_lease_key: leaseKey }) ?? []);
      const row = rows[0];
      return row
        ? { id: String(row.id), url: row.url, observations: row.observations, previous: row.previous, previousFinalUrl: row.previous_final_url }
        : null;
    },
    async beginLinkRequest(runId, checkId, leaseKey): Promise<RequestGate> {
      const gate = gateSchema.parse(await rpc('begin_link_request', {
        p_run_id: runId, p_check_id: Number(checkId), p_lease_key: leaseKey,
      }));
      return gate.kind === 'wait' ? { kind: 'wait', waitMs: gate.wait_ms } : gate;
    },
    async recordLinkCheck(runId, checkId, leaseKey, expectedObservations, record) {
      await rpc('record_link_check', {
        p_run_id: runId, p_check_id: Number(checkId), p_lease_key: leaseKey, p_expected_observations: expectedObservations,
        p_record: { observation: record.observation, state: record.state, outcome: record.outcome, error_code: record.errorCode },
      });
    },
    async linkCheckStatus(runId) {
      const status = statusSchema.parse(await rpc('link_check_status', { p_run_id: runId }));
      return { pending: status.pending, awaiting: status.awaiting, confirmInMs: status.confirm_in_ms, stop: status.stop };
    },
    async closeLinkChecks(runId, reason) {
      return count.parse(await rpc('close_link_checks', { p_run_id: runId, p_reason: reason }));
    },
  };
}
