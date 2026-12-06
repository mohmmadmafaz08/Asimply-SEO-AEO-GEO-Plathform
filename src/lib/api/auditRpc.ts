import type { z } from 'zod';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { ApiResult } from '@/src/lib/types';
import { getSupabaseClient } from '@/src/lib/supabase/client';
import { apiErr, ok } from './client';
import type { Paged } from './auditSchemas';
import { uuidSchema } from './workspaceDataSchema';

// Shared plumbing for the audit RPCs: input checks before any request, abortable calls, response
// validation and error mapping. A response of {status: "not_found"} (unknown id, another project or
// another tenant: indistinguishable on purpose) becomes null.

export type RpcOptions = { client?: SupabaseClient; signal?: AbortSignal };
export type PageRequest = { cursor?: string | null; limit?: number };

export const DEFAULT_PAGE_SIZE = 25;
export const MAX_PAGE_SIZE = 100;
const CURSOR = /^[A-Za-z0-9_-]{1,400}$/;

/** Codes the database raises for rejected input (errcode 22023, message "CODE: detail"). */
const INPUT_ERRORS = new Set(['INVALID_CURSOR', 'INVALID_FILTER', 'INVALID_LIMIT', 'INVALID_SORT', 'INVALID_RANGE']);

export function validIds(...ids: string[]): boolean {
  return ids.every((id) => uuidSchema.safeParse(id).success);
}

/** Null when the page request is acceptable, otherwise the reason. */
export function pageRequestError({ cursor, limit }: PageRequest): string | null {
  if (limit !== undefined && (!Number.isInteger(limit) || limit < 1 || limit > MAX_PAGE_SIZE)) return 'INVALID_LIMIT';
  if (cursor !== undefined && cursor !== null && !CURSOR.test(cursor)) return 'INVALID_CURSOR';
  return null;
}

/** Drops empty lists and blank text so only real filters are sent (the server rejects empty lists). */
export function compactFilters(filters: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(filters)) {
    if (value === undefined || value === null) continue;
    if (Array.isArray(value) && value.length === 0) continue;
    if (typeof value === 'string' && value.trim() === '') continue;
    result[key] = typeof value === 'string' && key === 'q' ? value.trim().slice(0, 200) : value;
  }
  return result;
}

function isNotFound(data: unknown): boolean {
  return typeof data === 'object' && data !== null && (data as { status?: unknown }).status === 'not_found';
}

export async function callAudit<T>(
  fn: string, args: Record<string, unknown>, schema: z.ZodType<T>, options: RpcOptions,
): Promise<ApiResult<T | null>> {
  try {
    const query = (options.client ?? getSupabaseClient()).rpc(fn, args);
    const { data, error } = await (options.signal ? query.abortSignal(options.signal) : query);
    if (error) {
      const code = /^([A-Z_]+): /.exec(error.message)?.[1];
      if (code && INPUT_ERRORS.has(code)) return apiErr(code, error.message.slice(code.length + 2), false);
      return apiErr('AUDIT_QUERY_FAILED', error.message);
    }
    if (isNotFound(data)) return ok(null);
    const parsed = schema.safeParse(data);
    if (!parsed.success) return apiErr('INVALID_AUDIT_DATA', 'The server returned invalid audit data.', false);
    return ok(parsed.data);
  } catch (error) {
    return apiErr('AUDIT_QUERY_FAILED', error instanceof Error ? error.message : 'The request could not be completed.');
  }
}

type ListResponse<T> = { items: T[]; total: number; has_more: boolean; next_cursor: string | null; snapshot?: 'final' | 'live' };

export function toPaged<T>(list: ListResponse<T>): Paged<T> {
  return { items: list.items, total: list.total, hasMore: list.has_more, nextCursor: list.next_cursor, snapshot: list.snapshot ?? 'final' };
}

/** Maps a list result to the paged shape, keeping errors and not-found (null) as they are. */
export function paged<T>(result: ApiResult<ListResponse<T> | null>): ApiResult<Paged<T> | null> {
  if (!result.ok) return result as ApiResult<Paged<T> | null>;
  return ok(result.data ? toPaged(result.data) : null);
}

export function pageArgs({ cursor, limit }: PageRequest): Record<string, unknown> {
  return { p_cursor: cursor ?? null, p_limit: limit ?? DEFAULT_PAGE_SIZE };
}
