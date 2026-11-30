import { z } from 'zod';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { ApiResult } from '@/src/lib/types';
import { getSupabaseClient } from '@/src/lib/supabase/client';
import { apiErr, ok } from './client';
import { type AnalysisRun, mapRun, RUN_COLUMNS, runRowSchema } from './analysisApi';
import { uuidSchema } from './workspaceDataSchema';

// Upper bounds per request. A homepage run has one page and at most a dozen findings;
// full-site runs (M4) will need server-side filtering and pagination beyond these caps.
export const FINDINGS_LIMIT = 1000;
export const PAGES_LIMIT = 500;
export const HISTORY_PAGE_SIZE = 20;

export const severitySchema = z.enum(['critical', 'high', 'medium', 'low']);
export const categorySchema = z.enum(['availability', 'metadata', 'headings', 'links', 'content']);
export type FindingSeverity = z.infer<typeof severitySchema>;
export type FindingCategory = z.infer<typeof categorySchema>;

const evidenceValueSchema = z.union([z.string(), z.number(), z.boolean(), z.null()]);

const findingRowSchema = z.object({
  id: uuidSchema,
  run_id: uuidSchema,
  page_id: uuidSchema,
  rule_id: z.string(),
  rule_version: z.number().int(),
  category: categorySchema,
  severity: severitySchema,
  title: z.string(),
  description: z.string(),
  recommendation: z.string(),
  evidence: z.record(z.string(), z.unknown()),
  created_at: z.string(),
  analysis_pages: z.object({ url: z.string(), final_url: z.string().nullable() }),
});

const pageRowSchema = z.object({
  id: uuidSchema,
  run_id: uuidSchema,
  url: z.string(),
  final_url: z.string().nullable(),
  http_status: z.number().int().nullable(),
  title: z.string().nullable(),
  meta_description: z.string().nullable(),
  headings: z.array(z.object({ level: z.number().int().min(1).max(6), text: z.string() })),
  internal_link_count: z.number().int(),
  external_link_count: z.number().int(),
  word_count: z.number().int(),
  fetched_at: z.string(),
});

export type AuditFinding = {
  id: string;
  runId: string;
  pageId: string;
  pageUrl: string;
  ruleId: string;
  ruleVersion: number;
  category: FindingCategory;
  severity: FindingSeverity;
  title: string;
  description: string;
  recommendation: string;
  /** Observed values recorded by the rule. Only scalar values are kept. */
  evidence: Record<string, string | number | boolean | null>;
  detectedAt: string;
};

export type AuditPage = {
  id: string;
  runId: string;
  url: string;
  finalUrl: string | null;
  httpStatus: number | null;
  title: string | null;
  metaDescription: string | null;
  headings: { level: number; text: string }[];
  internalLinkCount: number;
  externalLinkCount: number;
  wordCount: number;
  fetchedAt: string;
};

export type BoundedList<T> = { items: T[]; total: number; truncated: boolean };

function scalarEvidence(evidence: Record<string, unknown>): AuditFinding['evidence'] {
  const result: AuditFinding['evidence'] = {};
  for (const [key, value] of Object.entries(evidence)) {
    const parsed = evidenceValueSchema.safeParse(value);
    if (parsed.success) result[key] = parsed.data;
  }
  return result;
}

function failure<T>(code: string, error: unknown): ApiResult<T> {
  return apiErr(code, error instanceof Error ? error.message : 'The request could not be completed.');
}

function validIds(projectId: string, runId?: string): boolean {
  return uuidSchema.safeParse(projectId).success && (runId === undefined || uuidSchema.safeParse(runId).success);
}

/** One run of this project. Returns null for a run of another project (or tenant, via RLS). */
export async function getRun(
  projectId: string,
  runId: string,
  client: SupabaseClient = getSupabaseClient(),
): Promise<ApiResult<AnalysisRun | null>> {
  if (!validIds(projectId, runId)) return ok(null);
  try {
    const { data, error } = await client
      .from('analysis_runs')
      .select(RUN_COLUMNS)
      .eq('id', runId)
      .eq('project_id', projectId)
      .maybeSingle();
    if (error) return apiErr('ANALYSIS_RUN_LOAD_FAILED', error.message);
    if (!data) return ok(null);
    const parsed = runRowSchema.safeParse(data);
    if (!parsed.success) return apiErr('INVALID_ANALYSIS_DATA', 'Supabase returned invalid analysis data.', false);
    return ok(mapRun(parsed.data));
  } catch (error) {
    return failure('ANALYSIS_RUN_LOAD_FAILED', error);
  }
}

/** Position after the last run shown. Both fields are needed: runs can share a created_at. */
export type HistoryCursor = { createdAt: string; id: string };

const historyCursorSchema = z.object({ createdAt: z.iso.datetime({ offset: true }), id: uuidSchema });

/** Runs of a project, newest first, one page at a time (keyset on created_at, then id). */
export async function getRunHistory(
  projectId: string,
  after: HistoryCursor | null = null,
  client: SupabaseClient = getSupabaseClient(),
): Promise<ApiResult<{ runs: AnalysisRun[]; hasMore: boolean }>> {
  if (!validIds(projectId)) return apiErr('INVALID_PROJECT_ID', 'The project ID is invalid.', false);
  const cursor = after ? historyCursorSchema.safeParse(after) : null;
  if (cursor && !cursor.success) return apiErr('INVALID_HISTORY_CURSOR', 'The history position is invalid.', false);
  try {
    let query = client
      .from('analysis_runs')
      .select(RUN_COLUMNS)
      .eq('project_id', projectId)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(HISTORY_PAGE_SIZE + 1);
    if (cursor?.success) {
      // Validated values only; quoted because timestamps contain ':' and '+'.
      const { createdAt, id } = cursor.data;
      query = query.or(`created_at.lt."${createdAt}",and(created_at.eq."${createdAt}",id.lt.${id})`);
    }
    const { data, error } = await query;
    if (error) return apiErr('ANALYSIS_HISTORY_LOAD_FAILED', error.message);
    const parsed = z.array(runRowSchema).safeParse(data ?? []);
    if (!parsed.success) return apiErr('INVALID_ANALYSIS_DATA', 'Supabase returned invalid analysis data.', false);
    const runs = parsed.data.map(mapRun);
    return ok({ runs: runs.slice(0, HISTORY_PAGE_SIZE), hasMore: runs.length > HISTORY_PAGE_SIZE });
  } catch (error) {
    return failure('ANALYSIS_HISTORY_LOAD_FAILED', error);
  }
}

/** Findings of one run with their affected page, in one request. */
export async function getRunFindings(
  projectId: string,
  runId: string,
  client: SupabaseClient = getSupabaseClient(),
): Promise<ApiResult<BoundedList<AuditFinding>>> {
  if (!validIds(projectId, runId)) return apiErr('INVALID_ANALYSIS_RUN', 'The analysis run ID is invalid.', false);
  try {
    const { data, error, count } = await client
      .from('analysis_findings')
      .select(
        'id,run_id,page_id,rule_id,rule_version,category,severity,title,description,recommendation,evidence,created_at,analysis_pages!inner(url,final_url)',
        { count: 'exact' },
      )
      .eq('run_id', runId)
      .eq('project_id', projectId)
      .order('created_at', { ascending: true })
      .order('id', { ascending: true })
      .range(0, FINDINGS_LIMIT - 1);
    if (error) return apiErr('FINDINGS_LOAD_FAILED', error.message);
    const parsed = z.array(findingRowSchema).safeParse(data ?? []);
    if (!parsed.success) return apiErr('INVALID_FINDINGS_DATA', 'Supabase returned invalid findings data.', false);
    const items = parsed.data.map((row): AuditFinding => ({
      id: row.id,
      runId: row.run_id,
      pageId: row.page_id,
      pageUrl: row.analysis_pages.url,
      ruleId: row.rule_id,
      ruleVersion: row.rule_version,
      category: row.category,
      severity: row.severity,
      title: row.title,
      description: row.description,
      recommendation: row.recommendation,
      evidence: scalarEvidence(row.evidence),
      detectedAt: row.created_at,
    }));
    const total = count ?? items.length;
    return ok({ items, total, truncated: total > items.length });
  } catch (error) {
    return failure('FINDINGS_LOAD_FAILED', error);
  }
}

/** Pages analysed in one run. */
export async function getRunPages(
  projectId: string,
  runId: string,
  client: SupabaseClient = getSupabaseClient(),
): Promise<ApiResult<BoundedList<AuditPage>>> {
  if (!validIds(projectId, runId)) return apiErr('INVALID_ANALYSIS_RUN', 'The analysis run ID is invalid.', false);
  try {
    const { data, error, count } = await client
      .from('analysis_pages')
      .select(
        'id,run_id,url,final_url,http_status,title,meta_description,headings,internal_link_count,external_link_count,word_count,fetched_at',
        { count: 'exact' },
      )
      .eq('run_id', runId)
      .eq('project_id', projectId)
      .order('url', { ascending: true })
      .range(0, PAGES_LIMIT - 1);
    if (error) return apiErr('PAGES_LOAD_FAILED', error.message);
    const parsed = z.array(pageRowSchema).safeParse(data ?? []);
    if (!parsed.success) return apiErr('INVALID_PAGES_DATA', 'Supabase returned invalid page data.', false);
    const items = parsed.data.map((row): AuditPage => ({
      id: row.id,
      runId: row.run_id,
      url: row.url,
      finalUrl: row.final_url,
      httpStatus: row.http_status,
      title: row.title,
      metaDescription: row.meta_description,
      headings: row.headings,
      internalLinkCount: row.internal_link_count,
      externalLinkCount: row.external_link_count,
      wordCount: row.word_count,
      fetchedAt: row.fetched_at,
    }));
    const total = count ?? items.length;
    return ok({ items, total, truncated: total > items.length });
  } catch (error) {
    return failure('PAGES_LOAD_FAILED', error);
  }
}
