import type { AuditHistoryItem } from '@/src/lib/api/auditSchemas';

/**
 * Which two analyses to compare. The server decides compatibility (same scope, both succeeded, baseline older by
 * (created_at, id)); this module only proposes a default pair and the selector options, in the same order the server
 * uses. An explicit selection from the URL is never replaced: an invalid pair is shown with its reason instead.
 */
export type PairRun = Pick<AuditHistoryItem, 'id' | 'created_at' | 'scope' | 'status'>;

export type PairResolution =
  | { kind: 'pair'; baseId: string; currentId: string; source: 'explicit' | 'default' | 'completed' }
  | { kind: 'loading' }
  | { kind: 'need_more' }
  /**
   * No default pair: the latest succeeded run (if any) has no earlier succeeded run of its scope. alternative is the
   * newest comparable pair of another scope, offered as an explicit choice, never shown in its place.
   */
  | { kind: 'insufficient'; eligible: number; latest: PairRun | null; alternative: { baseId: string; currentId: string; scope: PairRun['scope'] } | null }
  /** The one analysis given in the URL is not in this project's history (or not accessible). */
  | { kind: 'unknown_run' }
  /** The one analysis given has no eligible partner of the same scope on the needed side. */
  | { kind: 'no_partner'; side: 'baseline' | 'current' };

/** Older first by (created_at, id), as the server orders runs (uuid order equals lowercase hex order). */
export function chronological(a: PairRun, b: PairRun): number {
  const time = Date.parse(a.created_at) - Date.parse(b.created_at);
  return time !== 0 ? time : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export const isEligible = (run: PairRun) => run.status === 'succeeded';
export const isOlder = (base: PairRun, current: PairRun) => chronological(base, current) < 0;

/** Succeeded runs, newest first. */
export function eligibleRuns(runs: PairRun[]): PairRun[] {
  return runs.filter(isEligible).sort((a, b) => chronological(b, a));
}

/** The newest eligible run that is older than current and has its scope. */
export function previousOf(current: PairRun, runs: PairRun[]): PairRun | null {
  return eligibleRuns(runs).find((run) => run.scope === current.scope && isOlder(run, current)) ?? null;
}

/**
 * The pair to show. Both ids given: exactly those. Only the current one: its previous eligible same-scope run (the
 * baseline is completed, never the current replaced). Only the baseline: its next eligible same-scope run. Neither:
 * the latest eligible run and its previous one. While history may hold an older run on a later page, need_more.
 */
export function resolvePair(
  baseId: string | null, currentId: string | null, runs: PairRun[] | undefined, hasMore: boolean,
): PairResolution {
  if (baseId && currentId) return { kind: 'pair', baseId, currentId, source: 'explicit' };
  if (!runs) return { kind: 'loading' };
  const eligible = eligibleRuns(runs);
  const find = (id: string) => runs.find((run) => run.id === id);
  if (currentId || baseId) {
    const known = find((currentId ?? baseId) as string);
    if (!known) return hasMore ? { kind: 'need_more' } : { kind: 'unknown_run' };
    const other = currentId
      ? previousOf(known, runs)
      : [...eligible].reverse().find((run) => run.scope === known.scope && isOlder(known, run)) ?? null;
    if (!other) {
      // History is newest first: an older partner may be on a later page, a newer one never is.
      if (hasMore && currentId) return { kind: 'need_more' };
      return { kind: 'no_partner', side: currentId ? 'baseline' : 'current' };
    }
    return currentId
      ? { kind: 'pair', baseId: other.id, currentId, source: 'completed' }
      : { kind: 'pair', baseId: baseId as string, currentId: other.id, source: 'completed' };
  }
  const latest = eligible[0];
  const previous = latest ? previousOf(latest, runs) : null;
  if (latest && previous) return { kind: 'pair', baseId: previous.id, currentId: latest.id, source: 'default' };
  if (hasMore) return { kind: 'need_more' };
  const other = eligible.find((run) => run.scope !== latest?.scope && previousOf(run, runs));
  const otherBase = other ? previousOf(other, runs) : null;
  return {
    kind: 'insufficient', eligible: eligible.length, latest: latest ?? null,
    alternative: other && otherBase ? { baseId: otherBase.id, currentId: other.id, scope: other.scope } : null,
  };
}
