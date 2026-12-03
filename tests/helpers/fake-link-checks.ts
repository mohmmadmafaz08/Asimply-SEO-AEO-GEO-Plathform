// In-memory double of the M4.5b link-check database functions (plan_link_checks, claim_link_check,
// begin_link_request, record_link_check, link_check_status, close_link_checks), mirroring the
// semantics that pgTAP verifies against Postgres. Used by FakeSiteStore.
import type {
  ClaimedLinkCheck, LinkCheckRecord, LinkCheckStatus, LinkCloseReason, ObservationOutcome, RequestGate,
} from '../../supabase/functions/_shared/crawl/links/types.ts';

export type FakeLinkRow = {
  id: string; url: string; state: 'pending' | 'leased' | 'awaiting_confirmation' | 'done';
  outcome: string | null; errorCode: string | null; requests: number; leaseKey?: string; confirmAt?: number;
  brokenViaRedirect: boolean | null;
  observations: Array<{ observedAt: number; outcome: ObservationOutcome; finalUrl: string | null }>;
};

const CONFIRM_AFTER_MS = 30_000;
const SEND_WINDOW_MS = 1_000;
const BUDGET_REASONS = new Set<string>(['TIME_LIMIT', 'STEP_LIMIT', 'REQUEST_LIMIT']);

export class FakeLinkChecks {
  targets: string[] = [];
  rows: FakeLinkRow[] = [];
  requestLimit = 1000;
  /** The run's last request time (begin_link_request and record_link_check set it). */
  lastRequestAt: number | null = null;

  constructor(private readonly now: () => number, private readonly crawlDelayMs: () => number) {}

  plan(limit: number): number {
    if (this.rows.length > 0) return this.rows.length;
    this.rows = this.targets.slice(0, Math.max(0, limit)).map((url, index) => ({
      id: `check-${index + 1}`, url, state: 'pending', outcome: null, errorCode: null, requests: 0, observations: [],
      brokenViaRedirect: null,
    }));
    return this.rows.length;
  }

  claim(leaseKey: string): ClaimedLinkCheck | null {
    if (this.stopped()) return null;
    const row = this.rows.find((r) => r.state === 'leased' && r.leaseKey === leaseKey)
      ?? this.rows.find((r) => r.state === 'awaiting_confirmation' && (r.confirmAt ?? Infinity) <= this.now())
      ?? this.rows.find((r) => r.state === 'pending');
    if (!row) return null;
    Object.assign(row, { state: 'leased', leaseKey });
    const last = row.observations.at(-1);
    return { id: row.id, url: row.url, observations: row.observations.length, previous: last?.outcome ?? null,
      previousFinalUrl: last?.finalUrl ?? null };
  }

  begin(checkId: string, leaseKey: string): RequestGate {
    const row = this.held(checkId, leaseKey);
    if (!row) return { kind: 'lost' };
    if (this.stopped()) return { kind: 'stopped' };
    const due = this.lastRequestAt === null ? 0 : this.lastRequestAt + this.crawlDelayMs() - this.now();
    if (due > 0) return { kind: 'wait', waitMs: due };
    if (this.used() >= this.requestLimit) return { kind: 'budget' };
    row.requests += 1;
    // The authorized request may still be written until the end of its send window.
    this.lastRequestAt = this.now() + SEND_WINDOW_MS;
    return { kind: 'send' };
  }

  record(checkId: string, leaseKey: string, expected: number, record: LinkCheckRecord): void {
    const row = this.held(checkId, leaseKey);
    if (!row || row.observations.length !== expected) return;
    row.observations.push({ observedAt: this.now(), outcome: record.observation.outcome, finalUrl: record.observation.final_url });
    Object.assign(row, { state: record.state, outcome: record.outcome, errorCode: record.errorCode, leaseKey: undefined,
      brokenViaRedirect: record.outcome === 'confirmed_broken' ? record.observation.hops > 0 : null });
    if (record.state === 'awaiting_confirmation') row.confirmAt = this.now() + CONFIRM_AFTER_MS;
    if (row.requests > 0) this.lastRequestAt = Math.max(this.lastRequestAt ?? 0, this.now());
  }

  status(): LinkCheckStatus {
    const awaiting = this.rows.filter((r) => r.state === 'awaiting_confirmation');
    const waits = awaiting.map((r) => Math.max(0, (r.confirmAt ?? 0) - this.now()));
    const pending = this.rows.filter((r) => r.state === 'pending' || r.state === 'leased').length;
    const stop = this.stopped() ? 'RATE_LIMITED'
      : this.used() >= this.requestLimit && pending + awaiting.length > 0 ? 'REQUEST_LIMIT' : null;
    return { pending, awaiting: awaiting.length, confirmInMs: waits.length > 0 ? Math.min(...waits) : null, stop };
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

  private stopped(): boolean {
    return this.rows.some((r) => r.outcome === 'rate_limited');
  }

  private used(): number {
    return this.rows.reduce((sum, r) => sum + r.requests, 0);
  }

  private held(checkId: string, leaseKey: string): FakeLinkRow | undefined {
    return this.rows.find((r) => r.id === checkId && r.state === 'leased' && r.leaseKey === leaseKey);
  }
}
