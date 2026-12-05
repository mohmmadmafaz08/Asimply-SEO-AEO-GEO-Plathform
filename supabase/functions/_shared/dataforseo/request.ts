// One DataForSEO API call with bounded retries, a timeout and a response size cap. Pure (dependencies injected) so
// the Node test runner can exercise it; `client.ts` wires in fetch and the zod envelope schema.
import type { DataForSeoConfig } from './endpoint.ts';
import { DataForSeoApiError, dataForSeoError, isSuccessStatus } from './errors.ts';

export const MAX_ATTEMPTS = 2;
export const TIMEOUT_MS = 130_000; // live tasks may run up to 120 s (docs: 50401)
export const MAX_RESPONSE_BYTES = 8 * 1024 * 1024;

export interface DataForSeoTask {
  id: string;
  status_code: number;
  status_message: string;
  cost: number;
  result: unknown[] | null;
}

export interface DataForSeoEnvelope {
  status_code: number;
  status_message: string;
  cost: number;
  tasks: DataForSeoTask[];
}

export type TaskOutcome =
  | { id: string; ok: true; cost: number; result: unknown[] }
  | { id: string; ok: false; cost: number; error: DataForSeoApiError };

export interface DataForSeoResponse {
  /** Total cost DataForSEO reported for the call (USD), as stated in the response. */
  cost: number;
  tasks: TaskOutcome[];
}

export interface RequestDeps {
  fetch: typeof fetch;
  /** Validates the envelope (zod in `client.ts`); throws on anything else. */
  parse: (value: unknown) => DataForSeoEnvelope;
  sleep: (ms: number) => Promise<void>;
}

export interface DataForSeoRequest {
  method: 'GET' | 'POST';
  /** Path below the version root, e.g. `appendix/user_data`. */
  path: string;
  /** POST body: an array of task objects (live endpoints take exactly one). */
  tasks?: Record<string, unknown>[];
}

async function readLimited(response: Response): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return '';
  const decoder = new TextDecoder();
  let text = '';
  let bytes = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    bytes += value.byteLength;
    if (bytes > MAX_RESPONSE_BYTES) {
      await reader.cancel();
      throw new DataForSeoApiError('DATAFORSEO_INVALID_RESPONSE', 'DataForSEO returned a response over the size limit.', false);
    }
    text += decoder.decode(value, { stream: true });
  }
}

async function attempt(config: Extract<DataForSeoConfig, { configured: true }>, request: DataForSeoRequest, deps: RequestDeps) {
  let response: Response;
  try {
    response = await deps.fetch(`${config.baseUrl}/${request.path.replace(/^\/+/, '')}`, {
      method: request.method,
      headers: { authorization: config.authorization, 'content-type': 'application/json' },
      body: request.method === 'POST' ? JSON.stringify(request.tasks ?? []) : undefined,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (error) {
    // Not retried: the request may have reached DataForSEO and been billed.
    const timeout = error instanceof DOMException && (error.name === 'TimeoutError' || error.name === 'AbortError');
    throw new DataForSeoApiError(timeout ? 'DATAFORSEO_TIMEOUT' : 'DATAFORSEO_NETWORK_ERROR',
      timeout ? 'DataForSEO did not answer in time.' : 'DataForSEO could not be reached.', false);
  }
  const text = await readLimited(response);
  let envelope: DataForSeoEnvelope;
  try {
    envelope = deps.parse(JSON.parse(text));
  } catch {
    if (response.status !== 200) throw dataForSeoError(response.status);
    throw new DataForSeoApiError('DATAFORSEO_INVALID_RESPONSE', 'DataForSEO returned an unexpected response.', false);
  }
  if (!isSuccessStatus(envelope.status_code)) throw dataForSeoError(envelope.status_code);
  return envelope;
}

/** Performs one call. Throws DataForSeoApiError for whole-call failures; per-task failures are returned as outcomes. */
export async function dataForSeoRequest(config: DataForSeoConfig, request: DataForSeoRequest, deps: RequestDeps): Promise<DataForSeoResponse> {
  if (!config.configured) {
    throw new DataForSeoApiError('DATAFORSEO_NOT_CONFIGURED', 'DataForSEO is not configured on this server.', false);
  }
  for (let attemptNumber = 1; ; attemptNumber += 1) {
    try {
      const envelope = await attempt(config, request, deps);
      return {
        cost: envelope.cost,
        tasks: envelope.tasks.map((task): TaskOutcome => isSuccessStatus(task.status_code)
          ? { id: task.id, ok: true, cost: task.cost, result: task.result ?? [] }
          : { id: task.id, ok: false, cost: task.cost, error: dataForSeoError(task.status_code) }),
      };
    } catch (error) {
      if (!(error instanceof DataForSeoApiError) || !error.retryable || attemptNumber >= MAX_ATTEMPTS) throw error;
      await deps.sleep(1_000 * attemptNumber);
    }
  }
}
