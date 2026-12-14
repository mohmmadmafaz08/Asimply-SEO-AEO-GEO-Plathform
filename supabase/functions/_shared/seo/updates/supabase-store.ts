// UpdatesStore and ImpactStore on Supabase (service role): ingestion through search_updates_sync_begin / _store /
// _sync_fail, assessments through the service-only input RPCs and seo_store_update_assessments.
import { z } from 'zod';
import { getServiceSupabase } from '../../supabase.ts';
import type { UpdatesStore } from './sync.ts';
import type { ImpactStore } from './impact/run.ts';

function fail(action: string, error: { message: string } | null): void {
  if (error) throw new Error(`${action} failed: ${error.message}`.slice(0, 300));
}

export function createSupabaseUpdatesStore(): UpdatesStore {
  const db = getServiceSupabase();
  return {
    async begin(source, leaseSeconds) {
      const { data, error } = await db.rpc('search_updates_sync_begin', { p_source: source, p_lease_seconds: leaseSeconds });
      fail('start update ingestion', error);
      return z.string().uuid().nullable().parse(data ?? null);
    },
    async store(source, token, items) {
      const { data, error } = await db.rpc('search_updates_store', { p_source: source, p_token: token, p_items: items });
      fail('store updates', error);
      return data;
    },
    async fail(source, token, code) {
      const { error } = await db.rpc('search_updates_sync_fail', { p_source: source, p_token: token, p_code: code });
      fail('record ingestion failure', error);
    },
  };
}

export function createSupabaseImpactStore(): ImpactStore {
  const db = getServiceSupabase();
  return {
    async begin(projectId) {
      const { data, error } = await db.rpc('seo_monitoring_begin', { p_project_id: projectId });
      fail('start assessment', error);
      return z.number().int().positive().parse(data);
    },
    async dataRange(projectId) {
      const { data, error } = await db.rpc('seo_update_data_range', { p_project_id: projectId });
      fail('load data range', error);
      return data;
    },
    async updates() {
      const { data, error } = await db.from('search_updates').select('id,kind,title,status,start_date,end_date,revision,docs_url')
        .order('start_date', { ascending: false }).limit(200);
      fail('load updates', error);
      return data ?? [];
    },
    async siteDays(projectId, start, end) {
      const { data, error } = await db.rpc('seo_update_site_days', { p_project_id: projectId, p_start: start, p_end: end });
      fail('load site days', error);
      return data;
    },
    async evidence(projectId, query) {
      const { data, error } = await db.rpc('seo_update_impact_evidence', { p_project_id: projectId, p_cs: query.post.start,
        p_ce: query.post.end, p_bs: query.baseline.start, p_be: query.baseline.end, p_rollout_start: query.rolloutStart });
      fail('load impact evidence', error);
      return data;
    },
    async settings(projectId) {
      const { data, error } = await db.from('seo_monitoring_settings').select('thresholds').eq('project_id', projectId).maybeSingle();
      fail('load thresholds', error);
      return data?.thresholds ?? null;
    },
    async save(projectId, payload) {
      const { data, error } = await db.rpc('seo_store_update_assessments', { p_project_id: projectId, p_payload: payload });
      fail('store assessments', error);
      return data;
    },
  };
}
