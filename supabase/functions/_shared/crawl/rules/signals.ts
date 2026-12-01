import type { PageRuleRecord, SignalStatus } from './types.ts';

// Evidence gates shared by the rules. A signal family that was not collected never yields a
// "missing" or "absent" finding; a truncated family only yields findings its kept items prove.

export function signal(record: PageRuleRecord, family: string): SignalStatus {
  const value = record.signal_status?.[family];
  return value === 'collected' || value === 'truncated' || value === 'unavailable' ? value : 'not_checked';
}

/** The family was read (completely or not): what was kept is real evidence. */
export const observed = (status: SignalStatus) => status === 'collected' || status === 'truncated';

/** HTML rules apply only to pages that were fetched and answered 2xx; error pages get availability findings. */
export function auditable(record: PageRuleRecord): boolean {
  return record.fetch_status === 'fetched' && record.http_status !== null
    && record.http_status >= 200 && record.http_status < 300;
}

export function stat(record: PageRuleRecord, key: string): unknown {
  return record.content_stats?.[key];
}

/** A head field cut at its storage limit: its length is a lower bound and it is never "missing". */
export function capped(record: PageRuleRecord, field: string): boolean {
  const fields = stat(record, 'truncated_fields');
  return Array.isArray(fields) && fields.includes(field);
}

export function headSource(record: PageRuleRecord): { status: string | null; reason: string | null } {
  const source = record.head_source;
  return {
    status: typeof source?.status === 'string' ? source.status : null,
    reason: typeof source?.reason === 'string' ? source.reason : null,
  };
}

/** Length in characters (code points), not UTF-16 units. */
export const characters = (value: string) => [...value].length;

export const clip = (value: string, max = 300) => (characters(value) > max ? [...value].slice(0, max).join('') : value);
