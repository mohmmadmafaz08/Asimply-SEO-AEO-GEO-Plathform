// Search Console API (webmasters v3): property list and Search Analytics queries. Responses are validated with zod;
// numbers are Google's (clicks and impressions are whole numbers delivered as doubles).
import { z } from 'zod';
import { googleRead, type HttpDeps } from './http.ts';
import { GoogleApiError } from './http.ts';

export type SearchType = 'web' | 'image' | 'video' | 'news';
export type GscDimension = 'date' | 'query' | 'page' | 'country' | 'device';

const siteSchema = z.object({
  siteUrl: z.string().min(1).max(2048),
  permissionLevel: z.string().min(1).max(64),
});
const sitesSchema = z.object({ siteEntry: z.array(siteSchema).max(5000).optional() });

export type GscSite = z.infer<typeof siteSchema>;

const rowSchema = z.object({
  keys: z.array(z.string().max(4096)).max(5).optional(),
  clicks: z.number().nonnegative(),
  impressions: z.number().nonnegative(),
  ctr: z.number().nonnegative().optional(),
  position: z.number().nonnegative().optional(),
});
const queryResponseSchema = z.object({
  rows: z.array(rowSchema).max(25_000).optional(),
  responseAggregationType: z.string().optional(),
  metadata: z.object({ first_incomplete_date: z.string().optional(), first_incomplete_hour: z.string().optional() }).optional(),
});

export type GscRow = { keys: string[]; clicks: number; impressions: number; position: number | null };
export type GscQueryResult = { rows: GscRow[]; aggregation: string | null; firstIncompleteDate: string | null; attempts: number };

export type GscQuery = {
  startDate: string;
  endDate: string;
  dimensions: GscDimension[];
  type: SearchType;
  rowLimit: number;
  startRow: number;
  dataState: 'final' | 'all';
};

export class SearchConsoleClient {
  constructor(private readonly deps: HttpDeps, private readonly apiBase: string, private readonly accessToken: string) {}

  private headers() {
    return { authorization: `Bearer ${this.accessToken}`, accept: 'application/json' };
  }

  async listSites(): Promise<GscSite[]> {
    const { body } = await googleRead(this.deps, `${this.apiBase}/sites`, { method: 'GET', headers: this.headers() });
    const parsed = sitesSchema.safeParse(body);
    if (!parsed.success) throw new GoogleApiError('GOOGLE_INVALID_RESPONSE', 'Search Console returned an invalid property list.');
    return parsed.data.siteEntry ?? [];
  }

  async query(siteUrl: string, query: GscQuery): Promise<GscQueryResult> {
    const url = `${this.apiBase}/sites/${encodeURIComponent(siteUrl)}/searchAnalytics/query`;
    const { body, attempts } = await googleRead(this.deps, url, {
      method: 'POST',
      headers: { ...this.headers(), 'content-type': 'application/json' },
      body: JSON.stringify(query),
    });
    const parsed = queryResponseSchema.safeParse(body ?? {});
    if (!parsed.success) throw new GoogleApiError('GOOGLE_INVALID_RESPONSE', 'Search Console returned invalid performance data.');
    const rows = (parsed.data.rows ?? []).map((row) => ({
      keys: row.keys ?? [],
      clicks: Math.round(row.clicks),
      impressions: Math.round(row.impressions),
      position: row.position !== undefined && row.position >= 1 ? row.position : null,
    }));
    if (rows.some((row) => row.keys.length !== query.dimensions.length)) {
      throw new GoogleApiError('GOOGLE_INVALID_RESPONSE', 'Search Console rows do not match the requested dimensions.');
    }
    return {
      rows,
      aggregation: parsed.data.responseAggregationType ?? null,
      firstIncompleteDate: parsed.data.metadata?.first_incomplete_date ?? null,
      attempts,
    };
  }
}
