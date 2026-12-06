// SyncStore on Supabase (service role). Rows are upserted on their natural keys, so replayed steps are idempotent.
import { z } from 'zod';
import { getServiceSupabase } from '../../supabase.ts';
import type { SearchType } from '../google/search-console.ts';
import type { DimensionRow, FetchedDay, StoredConnection, SyncRun, SyncStore, TotalRow } from './types.ts';

const CHUNK = 1000;

const runSchema = z.object({
  id: z.string().uuid(), project_id: z.string().uuid(), organization_id: z.string().uuid(), connection_id: z.string().uuid(),
  status: z.string(),
});
const connectionSchema = z.object({
  id: z.string().uuid(), project_id: z.string().uuid(), status: z.string(), property_url: z.string().nullable(),
  refresh_token_ciphertext: z.string().nullable(), refresh_token_nonce: z.string().nullable(), key_version: z.number().int().nullable(),
});

function fail(action: string, error: { message: string } | null): void {
  if (error) throw new Error(`${action} failed: ${error.message}`.slice(0, 300));
}

const hexToBytea = (hex: string | null) => (hex ? `\\x${hex}` : null);

async function inChunks<T>(rows: T[], write: (chunk: T[]) => Promise<void>): Promise<void> {
  for (let index = 0; index < rows.length; index += CHUNK) await write(rows.slice(index, index + CHUNK));
}

export function createSupabaseSyncStore(): SyncStore {
  const db = getServiceSupabase();
  const now = () => new Date().toISOString();
  return {
    async loadRun(runId) {
      const { data, error } = await db.from('gsc_sync_runs').select('id,project_id,organization_id,connection_id,status')
        .eq('id', runId).maybeSingle();
      fail('load sync run', error);
      if (!data) return null;
      const row = runSchema.parse(data);
      return { id: row.id, projectId: row.project_id, organizationId: row.organization_id, connectionId: row.connection_id, status: row.status };
    },
    async loadConnection(projectId): Promise<StoredConnection | null> {
      const { data, error } = await db.from('gsc_connections')
        .select('id,project_id,status,property_url,refresh_token_ciphertext,refresh_token_nonce,key_version')
        .eq('project_id', projectId).maybeSingle();
      fail('load connection', error);
      if (!data) return null;
      const row = connectionSchema.parse(data);
      return { id: row.id, projectId: row.project_id, status: row.status, propertyUrl: row.property_url,
        ciphertext: row.refresh_token_ciphertext, nonce: row.refresh_token_nonce, keyVersion: row.key_version };
    },
    async lastFetchedDay(projectId, searchType) {
      const { data, error } = await db.from('gsc_fetched_days').select('date').eq('project_id', projectId)
        .eq('search_type', searchType).eq('dimension_set', 'date').order('date', { ascending: false }).limit(1);
      fail('load fetched days', error);
      return z.array(z.object({ date: z.string() })).parse(data ?? [])[0]?.date ?? null;
    },
    async markRunning(runId, window) {
      const { error } = await db.from('gsc_sync_runs').update({ status: 'running', started_at: now(), heartbeat_at: now(),
        range_start: window?.start ?? null, range_end: window?.end ?? null }).eq('id', runId).in('status', ['queued', 'running']);
      fail('mark sync running', error);
    },
    async saveTotals(run: SyncRun, searchType: SearchType, rows: TotalRow[]) {
      await inChunks(rows, async (chunk) => {
        const { error } = await db.from('gsc_daily_totals').upsert(chunk.map((row) => ({
          project_id: run.projectId, organization_id: run.organizationId, search_type: searchType, date: row.date, clicks: row.clicks,
          impressions: row.impressions, position: row.position, fetched_at: now(),
        })), { onConflict: 'project_id,search_type,date' });
        fail('save totals', error);
      });
    },
    async saveRows(run: SyncRun, searchType: SearchType, rows: DimensionRow[]) {
      await inChunks(rows, async (chunk) => {
        const { error } = await db.from('gsc_dimension_daily').upsert(chunk.map((row) => ({
          project_id: run.projectId, organization_id: run.organizationId, search_type: searchType, dimension: row.dimension,
          date: row.date, key: row.key, key2: row.key2, page_key_hash: hexToBytea(row.pageKeyHash), clicks: row.clicks,
          impressions: row.impressions, position: row.position, fetched_at: now(),
        })), { onConflict: 'project_id,search_type,dimension,date,key_hash,key2_hash' });
        fail('save rows', error);
      });
    },
    async saveFetchedDays(run: SyncRun, searchType: SearchType, days: FetchedDay[]) {
      await inChunks(days, async (chunk) => {
        const { error } = await db.from('gsc_fetched_days').upsert(chunk.map((day) => ({
          project_id: run.projectId, organization_id: run.organizationId, search_type: searchType, dimension_set: day.dimensionSet,
          date: day.date, rows: day.rows, truncated: day.truncated, fetched_at: now(),
        })), { onConflict: 'project_id,search_type,dimension_set,date' });
        fail('save fetched days', error);
      });
    },
    async addProgress(runId, requests, rows) {
      const { data, error } = await db.from('gsc_sync_runs').select('requests_made,rows_written').eq('id', runId).single();
      fail('read progress', error);
      const current = z.object({ requests_made: z.number(), rows_written: z.number() }).parse(data);
      const update = await db.from('gsc_sync_runs').update({ requests_made: current.requests_made + requests,
        rows_written: current.rows_written + rows, heartbeat_at: now() }).eq('id', runId);
      fail('save progress', update.error);
    },
    async succeed(run) {
      const finished = now();
      const { error } = await db.from('gsc_sync_runs').update({ status: 'succeeded', finished_at: finished, heartbeat_at: finished })
        .eq('id', run.id).in('status', ['queued', 'running']);
      fail('finish sync run', error);
      const connection = await db.from('gsc_connections').update({ last_sync_at: finished, last_error_code: null, last_error_at: null,
        updated_at: finished }).eq('id', run.connectionId).eq('status', 'active');
      fail('update connection', connection.error);
    },
    async fail(runId, code, message) {
      const { error } = await db.from('gsc_sync_runs').update({ status: 'failed', error_code: code, error_message: message.slice(0, 500),
        finished_at: now() }).eq('id', runId).in('status', ['queued', 'running']);
      fail('fail sync run', error);
    },
    async requireReauthorization(projectId, code) {
      const { error } = await db.from('gsc_connections').update({ status: 'reauth_required', refresh_token_ciphertext: null,
        refresh_token_nonce: null, key_version: null, last_error_code: code, last_error_at: now(), updated_at: now() })
        .eq('project_id', projectId).in('status', ['active', 'authorized']);
      fail('require reauthorization', error);
    },
    async recordConnectionError(projectId, code) {
      const { error } = await db.from('gsc_connections').update({ last_error_code: code, last_error_at: now(), updated_at: now() })
        .eq('project_id', projectId);
      fail('record connection error', error);
    },
  };
}

/** Ends synchronization runs that stopped progressing (reconciler). */
export async function failStaleSyncRuns(): Promise<number> {
  const cutoff = new Date(Date.now() - 45 * 60_000).toISOString();
  const { data, error } = await getServiceSupabase().from('gsc_sync_runs').update({ status: 'failed', error_code: 'SYNC_STALLED',
    error_message: 'The synchronization stopped progressing and was ended.', finished_at: new Date().toISOString() })
    .in('status', ['queued', 'running']).lt('created_at', cutoff).select('id');
  fail('fail stale sync runs', error);
  return (data ?? []).length;
}
