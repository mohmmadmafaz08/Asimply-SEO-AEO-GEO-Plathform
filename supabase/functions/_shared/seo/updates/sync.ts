// Ingests Google's official update feed: one ingestion at a time (a lease), a bounded fetch (timeout, size cap, JSON
// only, no redirects), per-incident validation, then one atomic store (public.search_updates_store). A failure records
// its code and keeps every stored update; nothing is deleted when an incident ages out of Google's feed.
import { z } from 'zod';
import { contentHash, FEED_URL, FeedFormatError, parseFeed, UPDATES_SOURCE } from './parse.ts';

export const FEED_TIMEOUT_MS = 15_000;
export const FEED_MAX_BYTES = 1_000_000;
const LEASE_SECONDS = 120;

export interface UpdatesStore {
  /** A lease token, or null while another ingestion holds the lease. */
  begin(source: string, leaseSeconds: number): Promise<string | null>;
  store(source: string, token: string, items: Record<string, unknown>[]): Promise<unknown>;
  fail(source: string, token: string, code: string): Promise<void>;
}

export type FeedHttp = { fetch: (input: string, init: RequestInit) => Promise<Response> };

export type SyncOutcome =
  | { status: 'succeeded'; inserted: number; revised: number; unchanged: number; skipped: number }
  | { status: 'busy' }
  | { status: 'failed'; code: string };

export class FeedError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
  }
}

async function readCapped(response: Response, max: number): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return '';
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      throw new FeedError('FEED_TOO_LARGE', 'The feed is larger than expected.');
    }
    chunks.push(value);
  }
  const all = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    all.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(all);
}

/** Fetches and parses the official feed. Throws FeedError with a stable code. */
export async function fetchFeed(http: FeedHttp) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FEED_TIMEOUT_MS);
  try {
    let response: Response;
    try {
      response = await http.fetch(FEED_URL, { method: 'GET', redirect: 'manual', signal: controller.signal,
        headers: { accept: 'application/json', 'user-agent': 'search-updates-sync/1.0' } });
    } catch {
      throw new FeedError(controller.signal.aborted ? 'FEED_TIMEOUT' : 'FEED_UNREACHABLE', 'The official feed could not be reached.');
    }
    if (response.status !== 200) {
      await response.body?.cancel();
      throw new FeedError('FEED_HTTP_ERROR', `The official feed answered HTTP ${response.status}.`);
    }
    if (!(response.headers.get('content-type') ?? '').toLowerCase().includes('json')) {
      await response.body?.cancel();
      throw new FeedError('FEED_NOT_JSON', 'The official feed did not return JSON.');
    }
    const text = await readCapped(response, FEED_MAX_BYTES);
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      throw new FeedError('FEED_INVALID_JSON', 'The official feed is not valid JSON.');
    }
    try {
      return parseFeed(json);
    } catch (error) {
      if (error instanceof FeedFormatError) throw new FeedError('FEED_FORMAT_CHANGED', error.message);
      throw error;
    }
  } finally {
    clearTimeout(timer);
  }
}

const storedSchema = z.object({ inserted: z.number().int(), revised: z.number().int(), unchanged: z.number().int() });

export async function syncUpdates(store: UpdatesStore, http: FeedHttp): Promise<SyncOutcome> {
  const token = await store.begin(UPDATES_SOURCE, LEASE_SECONDS);
  if (!token) return { status: 'busy' };
  try {
    const feed = await fetchFeed(http);
    const items = await Promise.all(feed.items.map(async (item) => ({ ...item, content_hash: await contentHash(item) })));
    const stored = storedSchema.parse(await store.store(UPDATES_SOURCE, token, items));
    return { status: 'succeeded', ...stored, skipped: feed.skipped };
  } catch (error) {
    const code = error instanceof FeedError ? error.code : 'SYNC_FAILED';
    await store.fail(UPDATES_SOURCE, token, code).catch(() => undefined);
    return { status: 'failed', code };
  }
}
