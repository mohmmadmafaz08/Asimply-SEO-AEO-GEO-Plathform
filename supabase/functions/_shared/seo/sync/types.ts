// Contracts between the Search Console synchronization worker and its storage (Supabase in production, an in-memory
// fake in tests).
import type { SearchType } from '../google/search-console.ts';

export type DimensionSet = 'query' | 'page' | 'country' | 'device' | 'query_page';

export type SyncRun = { id: string; projectId: string; organizationId: string; connectionId: string; status: string };

export type StoredConnection = {
  id: string;
  projectId: string;
  status: string;
  propertyUrl: string | null;
  ciphertext: string | null;
  nonce: string | null;
  keyVersion: number | null;
};

export type TotalRow = { date: string; clicks: number; impressions: number; position: number | null };

export type DimensionRow = {
  dimension: DimensionSet;
  date: string;
  key: string;
  key2: string | null;
  /** sha256 hex of the crawler-normalized page URL, when the row has a page that could be normalized. */
  pageKeyHash: string | null;
  clicks: number;
  impressions: number;
  position: number | null;
};

export type FetchedDay = { dimensionSet: 'date' | DimensionSet; date: string; rows: number; truncated: boolean };

export type SyncStore = {
  loadRun(runId: string): Promise<SyncRun | null>;
  loadConnection(projectId: string): Promise<StoredConnection | null>;
  lastFetchedDay(projectId: string, searchType: SearchType): Promise<string | null>;
  markRunning(runId: string, window: { start: string; end: string } | null): Promise<void>;
  saveTotals(run: SyncRun, searchType: SearchType, rows: TotalRow[]): Promise<void>;
  saveRows(run: SyncRun, searchType: SearchType, rows: DimensionRow[]): Promise<void>;
  saveFetchedDays(run: SyncRun, searchType: SearchType, days: FetchedDay[]): Promise<void>;
  addProgress(runId: string, requests: number, rows: number): Promise<void>;
  succeed(run: SyncRun): Promise<void>;
  fail(runId: string, code: string, message: string): Promise<void>;
  /** Google refused the stored authorization: delete it and require reconnection. */
  requireReauthorization(projectId: string, code: string): Promise<void>;
  recordConnectionError(projectId: string, code: string): Promise<void>;
};

export class SyncError extends Error {
  constructor(readonly code: string, message: string, readonly retriable: boolean) {
    super(message);
    this.name = 'SyncError';
  }
}
