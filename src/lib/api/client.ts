import type { ApiResult } from '@/src/lib/types';

export async function apiDelay(ms = 140): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

export function ok<T>(data: T, meta?: ApiResult<T>['meta']): ApiResult<T> {
  return { ok: true, data, meta };
}

export function apiErr<T>(code: string, message: string, retryable = true): ApiResult<T> {
  return {
    ok: false,
    data: null,
    error: { code, message, retryable },
  };
}
