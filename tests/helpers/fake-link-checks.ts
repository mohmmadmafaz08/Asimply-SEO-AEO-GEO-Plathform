// In-memory double of the M4.5b link-check database functions (plan_link_checks, claim_link_check,
// begin_link_request, record_link_check, link_check_status, close_link_checks), mirroring the
// semantics that pgTAP verifies against Postgres. Used by FakeSiteStore.
import type {
  ClaimedLinkCheck, LinkCheckRecord, LinkCheckStatus, LinkCloseReason, ObservationOutcome,
} from '../../supabase/functions/_shared/crawl/links/types.ts';

export type FakeLinkRow = {
  id: string; url: string; state: 'pending' | 'leased' | 'awaiting_confirmation' | 'done';
  outcome: string | null; errorCode: string | null; requests: number; leaseKey?: string; confirmAt?: number;
  observations: Array<{ observedAt: number; outcome: ObservationOutcome }>;
};

const CONFIRM_AFTER_MS = 30_000;
const BUDGET_REASONS = new Set<string>(['TIME_LIMIT', 'STEP_LIMIT', 'REQUEST_LIMIT']);

export class FakeLinkChecks {
  targets: string[] = [];
  rows: FakeLinkRow[] = [];
  requestLimit = 1000;

  constructor(private readonly now: () => number) {}

  plan(limit: number): number {
    if (this.rows.length > 0) return this.rows.length;
    this.rows = this.targets.slice(0, Math.max(0, limit)).map((url, index) => ({
      id: `check-${index + 1}`, url, state: 'pending', outcome: null, errorCode: null, requests: 0, observations: [],
    }));
    return this.rows.length;
  }

  claim(leaseKey: string, allowNew: boolean): ClaimedLinkCheck | null {
    const row = this.rows.find((r) => r.state === 'leased' && r.leaseKey === leaseKey)
      ?? this.rows.find((r) => r.state === 'awaiting_confirmation' && (r.confirmAt ?? Infinity) <= this.now())
      ?? (allowNew ? this.rows.find((r) => r.state === 'pending') : undefined);
    if (!row) return null;
    Object.assign(row, { state: 'leased', leaseKey });
    return { id: row.id, url: row.url, observations: row.observations.length, previous: row.observations.at(-1)?.outcome ?? null };
  }

  begin(checkId: string, leaseKey: string): boolean {
    const row = this.held(checkId, leaseKey);
    if (!row) throw new Error('The link check is not held under this key');
    if (this.rows.reduce((sum, r) => sum + r.requests, 0) >= this.requestLimit) return false;
    row.requests += 1;
    return true;
  }

  record(checkId: string, leaseKey: string, record: LinkCheckRecord): void {
    const row = this.held(checkId, leaseKey);
    if (!row) return;
    row.observations.push({ observedAt: this.now(), outcome: record.observation.outcome });
    Object.assign(row, { state: record.state, outcome: record.outcome, errorCode: record.errorCode, leaseKey: undefined });
    if (record.state === 'awaiting_confirmation') row.confirmAt = this.now() + CONFIRM_AFTER_MS;
  }

  status(): LinkCheckStatus {
    const awaiting = this.rows.filter((r) => r.state === 'awaiting_confirmation');
    const waits = awaiting.map((r) => Math.max(0, (r.confirmAt ?? 0) - this.now()));
    return {
      pending: this.rows.filter((r) => r.state === 'pending' || r.state === 'leased').length,
      awaiting: awaiting.length,
      confirmInMs: waits.length > 0 ? Math.min(...waits) : null,
    };
  }

  close(reason: LinkCloseReason | 'RUN_ENDED'): number {
    const open = this.rows.filter((r) => r.state !== 'done');
    const outcome = BUDGET_REASONS.has(reason) ? 'budget_skipped' : 'unchecked';
    for (const row of open) Object.assign(row, { state: 'done', outcome, errorCode: reason, leaseKey: undefined });
    return open.length;
  }

  summary(): Record<string, number> {
    const counts: Record<string, number> = {};
    for (const row of this.rows) if (row.outcome) counts[row.outcome] = (counts[row.outcome] ?? 0) + 1;
    return counts;
  }

  private held(checkId: string, leaseKey: string): FakeLinkRow | undefined {
    return this.rows.find((r) => r.id === checkId && r.state === 'leased' && r.leaseKey === leaseKey);
  }
}
