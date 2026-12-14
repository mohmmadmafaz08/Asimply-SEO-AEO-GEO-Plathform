// Search Console synchronization run (Inngest steps). Each step is idempotent: rows are upserted on their natural key,
// so a replayed step rewrites the same rows. Step results carry counts only (never tokens: Inngest stores them).
// Web search is synchronized for every dimension; image, video and news for property totals only.
import { normalizeUrl, urlHash } from '../../crawl/url-normalize.ts';
import type { GoogleConfig } from '../google/config.ts';
import { GoogleApiError, type HttpDeps } from '../google/http.ts';
import { refreshAccessToken } from '../google/oauth.ts';
import { type GscDimension, SearchConsoleClient, type SearchType } from '../google/search-console.ts';
import { decryptToken, fromPgBytea, tokenContext, TokenCryptoError } from '../token-crypto.ts';
import { eachDay, finalThrough, syncWindow } from './plan.ts';
import { type DimensionRow, type DimensionSet, type FetchedDay, type SyncRun, type SyncStore, SyncError } from './types.ts';

export const ROW_LIMIT = 25_000;
export const MAX_PAGES_PER_SET = 4;
export const DIMENSION_SETS: DimensionSet[] = ['query', 'page', 'country', 'device', 'query_page'];
const TOTALS_ONLY_TYPES: SearchType[] = ['image', 'video', 'news'];

export type SyncStepRunner = { run: <T>(id: string, fn: () => Promise<T>) => Promise<T> };

export type SyncDeps = {
  store: SyncStore;
  http: HttpDeps;
  config: GoogleConfig | null;
  importKey: () => Promise<CryptoKey>;
  now: () => number;
  nonRetriable: (error: SyncError) => Error;
  refreshInsights?: (projectId: string) => Promise<unknown>;
  evaluateMonitoring?: (projectId: string) => Promise<unknown>;
  /** M8: re-assesses the official updates for the project on the new data. */
  assessUpdates?: (projectId: string) => Promise<unknown>;
};

const DIMENSIONS: Record<DimensionSet, GscDimension[]> = {
  query: ['date', 'query'], page: ['date', 'page'], country: ['date', 'country'], device: ['date', 'device'],
  query_page: ['date', 'query', 'page'],
};

async function pageKeyHash(url: string): Promise<string | null> {
  const normalized = normalizeUrl(url);
  return normalized.ok ? urlHash(normalized.normalizedUrl) : null;
}

export function toSyncError(error: unknown): SyncError {
  if (error instanceof SyncError) return error;
  if (error instanceof GoogleApiError) return new SyncError(error.code, error.message, error.retryable);
  if (error instanceof TokenCryptoError) return new SyncError(error.code, error.message, false);
  return new SyncError('SYNC_FAILED', 'The synchronization failed unexpectedly.', true);
}

async function client(deps: SyncDeps, run: SyncRun): Promise<{ api: SearchConsoleClient; propertyUrl: string }> {
  if (!deps.config) throw new SyncError('GSC_NOT_CONFIGURED', 'Google Search Console is not configured on the server.', false);
  const connection = await deps.store.loadConnection(run.projectId);
  if (!connection || connection.id !== run.connectionId || connection.status !== 'active' || !connection.propertyUrl
    || !connection.ciphertext || !connection.nonce || connection.keyVersion === null) {
    throw new SyncError('GSC_NOT_CONNECTED', 'Search Console is no longer connected with a selected property.', false);
  }
  const refreshToken = await decryptToken(await deps.importKey(),
    { ciphertext: fromPgBytea(connection.ciphertext), nonce: fromPgBytea(connection.nonce), keyVersion: connection.keyVersion },
    tokenContext(connection.id, connection.projectId));
  const accessToken = await refreshAccessToken(deps.http, deps.config, refreshToken);
  return { api: new SearchConsoleClient(deps.http, deps.config.endpoints.api, accessToken), propertyUrl: connection.propertyUrl };
}

async function syncTotals(deps: SyncDeps, run: SyncRun, type: SearchType, window: { start: string; end: string }) {
  const { api, propertyUrl } = await client(deps, run);
  const result = await api.query(propertyUrl, {
    startDate: window.start, endDate: window.end, dimensions: ['date'], type, rowLimit: ROW_LIMIT, startRow: 0, dataState: 'all',
  });
  const last = finalThrough(window, result.firstIncompleteDate, result.rows.map((row) => row.keys[0]));
  if (!last) {
    await deps.store.addProgress(run.id, result.attempts + 1, 0);
    return { finalThrough: null, rows: 0 };
  }
  const rows = result.rows.filter((row) => row.keys[0] <= last)
    .map((row) => ({ date: row.keys[0], clicks: row.clicks, impressions: row.impressions, position: row.position }));
  const withRows = new Set(rows.map((row) => row.date));
  await deps.store.saveTotals(run, type, rows);
  await deps.store.saveFetchedDays(run, type, eachDay(window.start, last)
    .map((date) => ({ dimensionSet: 'date', date, rows: withRows.has(date) ? 1 : 0, truncated: false })));
  await deps.store.addProgress(run.id, result.attempts + 1, rows.length);
  return { finalThrough: last, rows: rows.length };
}

async function syncSet(deps: SyncDeps, run: SyncRun, set: DimensionSet, window: { start: string; end: string }) {
  const { api, propertyUrl } = await client(deps, run);
  const perDay = new Map<string, number>();
  let requests = 1;
  let written = 0;
  let truncated = false;
  for (let page = 0; page < MAX_PAGES_PER_SET; page += 1) {
    const result = await api.query(propertyUrl, {
      startDate: window.start, endDate: window.end, dimensions: DIMENSIONS[set], type: 'web', rowLimit: ROW_LIMIT,
      startRow: page * ROW_LIMIT, dataState: 'final',
    });
    requests += result.attempts;
    const rows: DimensionRow[] = [];
    for (const row of result.rows) {
      const [date, key, key2] = row.keys;
      if (!key || date < window.start || date > window.end) continue;
      const page_ = set === 'page' ? key : set === 'query_page' ? key2 : null;
      rows.push({ dimension: set, date, key: key.slice(0, 2048), key2: set === 'query_page' ? (key2 ?? '').slice(0, 2048) || null : null,
        pageKeyHash: page_ ? await pageKeyHash(page_) : null, clicks: row.clicks, impressions: row.impressions, position: row.position });
      perDay.set(date, (perDay.get(date) ?? 0) + 1);
    }
    await deps.store.saveRows(run, 'web', rows.filter((row) => set !== 'query_page' || row.key2 !== null));
    written += rows.length;
    if (result.rows.length < ROW_LIMIT) break;
    truncated = page === MAX_PAGES_PER_SET - 1;
  }
  const days: FetchedDay[] = eachDay(window.start, window.end)
    .map((date) => ({ dimensionSet: set, date, rows: perDay.get(date) ?? 0, truncated }));
  await deps.store.saveFetchedDays(run, 'web', days);
  await deps.store.addProgress(run.id, requests, written);
  return { rows: written, truncated };
}

/** Runs one synchronization. Failures are recorded on the run; non-retriable ones end it immediately. */
export type SyncSummary = { runId: string; upToDate: boolean } & Record<string, number | boolean | string | null>;

export async function runGscSync(input: { runId: string }, step: SyncStepRunner, deps: SyncDeps): Promise<SyncSummary> {
  const guarded = async <T>(id: string, fn: () => Promise<T>): Promise<T> => {
    try {
      return await step.run(id, fn);
    } catch (error) {
      const failure = toSyncError(error);
      if (failure.retriable) throw error;
      await step.run(`fail-${id}`, () => recordFailure(deps, input.runId, failure));
      throw deps.nonRetriable(failure);
    }
  };

  const run = await guarded('load', async () => {
    const loaded = await deps.store.loadRun(input.runId);
    if (!loaded) throw new SyncError('SYNC_RUN_NOT_FOUND', 'The synchronization run does not exist.', false);
    if (loaded.status !== 'queued' && loaded.status !== 'running') throw new SyncError('SYNC_RUN_FINISHED', 'The run already finished.', false);
    return loaded;
  });
  const windows = await guarded('plan', async () => {
    const plan: Partial<Record<SearchType, { start: string; end: string } | null>> = {};
    for (const type of ['web', ...TOTALS_ONLY_TYPES] as SearchType[]) {
      plan[type] = syncWindow(deps.now(), await deps.store.lastFetchedDay(run.projectId, type));
    }
    await deps.store.markRunning(run.id, plan.web ?? null);
    return plan;
  });

  const web = windows.web ?? null;
  const summary: Record<string, number | boolean | string | null> = {};
  if (web) {
    const totals = await guarded('totals-web', () => syncTotals(deps, run, 'web', web));
    summary.finalThrough = totals.finalThrough;
    if (totals.finalThrough) {
      const finalWindow = { start: web.start, end: totals.finalThrough };
      for (const set of DIMENSION_SETS) {
        const result = await guarded(`rows-${set}`, () => syncSet(deps, run, set, finalWindow));
        summary[set] = result.rows;
        if (result.truncated) summary[`${set}Truncated`] = true;
      }
    }
  }
  for (const type of TOTALS_ONLY_TYPES) {
    const window = windows[type];
    if (window) await guarded(`totals-${type}`, () => syncTotals(deps, run, type, window));
  }
  await guarded('finish', () => deps.store.succeed(run));
  if (deps.refreshInsights) {
    // Insights are derived data: a failure here does not undo a successful synchronization.
    await step.run('insights', async () => {
      try {
        await deps.refreshInsights?.(run.projectId);
        return { refreshed: true };
      } catch {
        return { refreshed: false };
      }
    });
  }
  if (deps.evaluateMonitoring) {
    // Monitoring is derived data too: the evaluation records its own outcome; a failure leaves the previous one.
    summary.monitoring = await step.run('monitoring', async () => {
      try {
        await deps.evaluateMonitoring?.(run.projectId);
        return 'evaluated';
      } catch {
        return 'failed';
      }
    });
  }
  if (deps.assessUpdates) {
    // Impact assessments are derived data: each stores its own outcome; a failure leaves the previous ones.
    summary.updates = await step.run('update-impact', async () => {
      try {
        await deps.assessUpdates?.(run.projectId);
        return 'assessed';
      } catch {
        return 'failed';
      }
    });
  }
  return { runId: run.id, upToDate: !web, ...summary };
}

export async function recordFailure(deps: Pick<SyncDeps, 'store'>, runId: string, failure: SyncError) {
  const run = await deps.store.loadRun(runId);
  if (run && failure.code === 'GOOGLE_AUTH_REVOKED') await deps.store.requireReauthorization(run.projectId, failure.code);
  else if (run && failure.code === 'GOOGLE_PERMISSION_DENIED') await deps.store.recordConnectionError(run.projectId, failure.code);
  await deps.store.fail(runId, failure.code, failure.message);
  return { failed: failure.code };
}
