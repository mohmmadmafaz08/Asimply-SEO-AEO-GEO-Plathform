import { RunFinishedError } from '../analysis/store.ts';

// A finished run (cancelled, reaped, ended elsewhere) turns any coordinator step into a clean stop.

export type Ended = { ended: true };

export type GuardedRun = <T>(id: string, fn: () => Promise<T>) => Promise<T | Ended>;

export function guarded<T>(fn: () => Promise<T>): () => Promise<T | Ended> {
  return async () => {
    try {
      return await fn();
    } catch (error) {
      if (error instanceof RunFinishedError) return { ended: true };
      throw error;
    }
  };
}

export const isEnded = (value: unknown): value is Ended =>
  typeof value === 'object' && value !== null && (value as Ended).ended === true;
