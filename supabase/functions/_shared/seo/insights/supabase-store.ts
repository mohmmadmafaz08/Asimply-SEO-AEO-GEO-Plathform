// InsightsStore on Supabase (service role): the engine reads through the service-only input RPCs and writes through
// public.seo_store_insights, which replaces one generation atomically.
import { z } from 'zod';
import { getServiceSupabase } from '../../supabase.ts';
import type { InsightsStore } from './refresh.ts';

function fail(action: string, error: { message: string } | null): void {
  if (error) throw new Error(`${action} failed: ${error.message}`.slice(0, 300));
}

export function createSupabaseInsightsStore(): InsightsStore {
  const db = getServiceSupabase();
  return {
    async loadProject(projectId) {
      const { data, error } = await db.from('projects').select('domain,name').eq('id', projectId).maybeSingle();
      fail('load project', error);
      return data ? z.object({ domain: z.string(), name: z.string() }).parse(data) : null;
    },
    async loadBusiness(projectId) {
      const { data, error } = await db.from('business_contexts').select('industry,products_services,target_locations,target_audience')
        .eq('project_id', projectId).maybeSingle();
      fail('load business context', error);
      if (!data) return null;
      const row = z.object({ industry: z.string(), products_services: z.array(z.string()), target_locations: z.array(z.string()),
        target_audience: z.string() }).parse(data);
      return { industry: row.industry, productsServices: row.products_services, targetLocations: row.target_locations,
        targetAudience: row.target_audience };
    },
    async lastFinalWebDate(projectId) {
      const { data, error } = await db.from('gsc_fetched_days').select('date').eq('project_id', projectId).eq('search_type', 'web')
        .eq('dimension_set', 'query').order('date', { ascending: false }).limit(1);
      fail('load last final date', error);
      return z.array(z.object({ date: z.string() })).parse(data ?? [])[0]?.date ?? null;
    },
    async auditInputs(projectId) {
      const { data, error } = await db.rpc('seo_audit_inputs', { p_project_id: projectId });
      fail('load audit inputs', error);
      return data;
    },
    async searchInputs(projectId, period) {
      const { data, error } = await db.rpc('seo_engine_inputs', { p_project_id: projectId, p_search_type: 'web', p_start: period.start,
        p_end: period.end, p_compare_start: period.compareStart, p_compare_end: period.compareEnd });
      fail('load search inputs', error);
      return data;
    },
    async savedKeywords(projectId) {
      const { data, error } = await db.from('seo_saved_keywords').select('keyword').eq('project_id', projectId).limit(1000);
      fail('load saved keywords', error);
      return z.array(z.object({ keyword: z.string() })).parse(data ?? []).map((row) => row.keyword);
    },
    async thresholdOverrides(projectId) {
      const { data, error } = await db.from('seo_settings').select('thresholds').eq('project_id', projectId).maybeSingle();
      fail('load seo settings', error);
      return z.object({ thresholds: z.record(z.string(), z.unknown()) }).nullable().parse(data)?.thresholds ?? {};
    },
    async store(projectId, payload) {
      const { data, error } = await db.rpc('seo_store_insights', { p_project_id: projectId, p_payload: payload });
      fail('store insights', error);
      return data;
    },
  };
}
