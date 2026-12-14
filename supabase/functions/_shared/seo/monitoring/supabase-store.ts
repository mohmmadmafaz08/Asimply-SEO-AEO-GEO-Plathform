// MonitoringStore and scheduler queries on Supabase (service role). Reads go through the service-only input RPCs;
// writes through public.seo_store_monitoring and public.seo_create_sync_run.
import { z } from 'zod';
import { getServiceSupabase } from '../../supabase.ts';
import type { MonitoringStore } from './run.ts';

function fail(action: string, error: { message: string } | null): void {
  if (error) throw new Error(`${action} failed: ${error.message}`.slice(0, 300));
}

export function createSupabaseMonitoringStore(): MonitoringStore {
  const db = getServiceSupabase();
  return {
    async begin(projectId) {
      const { data, error } = await db.rpc('seo_monitoring_begin', { p_project_id: projectId });
      fail('start monitoring evaluation', error);
      return z.number().int().positive().parse(data);
    },
    async lastFinalDay(projectId) {
      const { data, error } = await db.from('gsc_fetched_days').select('date').eq('project_id', projectId).eq('search_type', 'web')
        .eq('dimension_set', 'date').order('date', { ascending: false }).limit(1);
      fail('load last final day', error);
      return z.array(z.object({ date: z.string() })).parse(data ?? [])[0]?.date ?? null;
    },
    async inputs(projectId, end) {
      const { data, error } = await db.rpc('seo_monitoring_inputs', { p_project_id: projectId, p_end: end });
      fail('load monitoring inputs', error);
      return data;
    },
    async investigation(projectId, query) {
      const { data, error } = await db.rpc('seo_event_investigation', {
        p_project_id: projectId, p_scope: query.scope, p_subject: query.subjectKey ? `\\x${query.subjectKey}` : null,
        p_cs: query.current.start, p_ce: query.current.end, p_bs: query.baseline.start, p_be: query.baseline.end,
      });
      fail('load investigation evidence', error);
      return data;
    },
    async save(projectId, payload) {
      const { data, error } = await db.rpc('seo_store_monitoring', { p_project_id: projectId, p_payload: payload });
      fail('store monitoring', error);
      return data;
    },
  };
}

const dueSchema = z.array(z.object({ project_id: z.string().uuid(), organization_id: z.string().uuid() }));

/** Projects due for a scheduled synchronization (limits and intervals are enforced in SQL). */
export async function dueProjects(limit: number): Promise<{ projectId: string }[]> {
  const { data, error } = await getServiceSupabase().rpc('seo_monitoring_due', { p_limit: limit });
  fail('load due projects', error);
  return dueSchema.parse(data ?? []).map((row) => ({ projectId: row.project_id }));
}

/**
 * Creates a scheduled run; null when the project already has an active run, or the project (SL001) or its organization
 * (SL002, 10 scheduled runs in 24 hours, enforced at creation) reached its limit meanwhile.
 */
export async function createScheduledRun(projectId: string): Promise<string | null> {
  const { data, error } = await getServiceSupabase().rpc('seo_create_sync_run', { p_project_id: projectId, p_actor: 'asimply', p_trigger: 'scheduled' });
  if (error) {
    if (error.code === 'SL001' || error.code === 'SL002' || error.code === 'SC001') return null;
    fail('create scheduled run', error);
  }
  const row = z.object({ run_id: z.string().uuid(), created: z.boolean() }).parse(data);
  return row.created ? row.run_id : null;
}
