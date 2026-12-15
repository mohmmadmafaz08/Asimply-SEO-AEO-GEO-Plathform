import { z } from 'zod';
import { ClerkConfigurationError, verifyClerkRequest } from '../_shared/clerk.ts';
import { competitorAnalysisEnabled } from '../_shared/competitors/enabled.ts';
import { competitorAnalysisEvent } from '../_shared/competitors/events.ts';
import { createSupabaseCompetitorStore } from '../_shared/competitors/supabase-store.ts';
import { refreshReport } from '../_shared/competitors/worker.ts';
import { inngest, inngestEventKeyConfigured } from '../_shared/inngest.ts';
import { getServiceSupabase } from '../_shared/supabase.ts';
import { handleCompetitors } from './handler.ts';
import type { CompetitorsDeps, Result } from './types.ts';

const projectSchema = z.object({ id: z.string().uuid(), organization_id: z.string().uuid(), domain: z.string(), verification_status: z.string(), archived: z.boolean() });
const idSchema = z.object({ id: z.string().uuid() });

function deps(): CompetitorsDeps {
  const db = getServiceSupabase();
  async function write<T>(name: string, args: Record<string, unknown>, read: (data: unknown) => T): Promise<Result<T>> {
    const { data, error } = await db.rpc(name, args);
    return error ? { ok: false, code: error.code ?? null } : { ok: true, value: read(data) };
  }
  const done = () => null;
  return {
    authenticate: async (request) => {
      try {
        return { ok: true, subject: (await verifyClerkRequest(request)).subject };
      } catch (error) {
        return { ok: false, misconfigured: error instanceof ClerkConfigurationError };
      }
    },
    enabled: () => competitorAnalysisEnabled((name) => Deno.env.get(name)),
    eventsConfigured: inngestEventKeyConfigured,
    loadProject: async (id) => {
      const { data, error } = await db.from('projects').select('id,organization_id,domain,verification_status,archived').eq('id', id).maybeSingle();
      const row = projectSchema.nullable().safeParse(data);
      if (error || !row.success) return { ok: false };
      return { ok: true, value: row.data && { id: row.data.id, organizationId: row.data.organization_id, domain: row.data.domain,
        verificationStatus: row.data.verification_status, archived: row.data.archived } };
    },
    loadRole: async (organizationId, subject) => {
      const { data, error } = await db.from('organization_members').select('role').eq('organization_id', organizationId).eq('user_id', subject).maybeSingle();
      const row = z.object({ role: z.enum(['owner', 'admin', 'editor', 'viewer']) }).nullable().safeParse(data);
      return error || !row.success ? { ok: false } : { ok: true, value: row.data?.role ?? null };
    },
    contextCompetitors: async (projectId) => {
      const { data } = await db.from('business_contexts').select('competitor_urls').eq('project_id', projectId).maybeSingle();
      return z.object({ competitor_urls: z.array(z.string()) }).nullable().catch(null).parse(data)?.competitor_urls ?? [];
    },
    add: (projectId, competitor, actor) => write('competitor_add', { p_project_id: projectId, p_competitor: competitor, p_actor: actor }, (data) => idSchema.parse(data).id),
    update: (projectId, id, changes, actor) => write('competitor_update', { p_project_id: projectId, p_id: id, p_changes: changes, p_actor: actor }, done),
    remove: (projectId, id, actor) => write('competitor_remove', { p_project_id: projectId, p_id: id, p_actor: actor }, done),
    schedule: (projectId, frequency, actor) => write('competitor_settings_save', { p_project_id: projectId, p_frequency: frequency, p_actor: actor }, done),
    createRun: (projectId, refresh, actor) => write('competitor_run_create', { p_project_id: projectId, p_trigger: 'manual', p_refresh: refresh, p_actor: actor },
      (data) => idSchema.extend({ created: z.boolean() }).parse(data)),
    dispatch: async (runId, projectId) => {
      await inngest.send(competitorAnalysisEvent(runId, projectId));
    },
    failRun: async (runId, code) => {
      await createSupabaseCompetitorStore().finish(runId, 0, code);
    },
    decide: (projectId, decision, actor) => write('competitor_opportunity_save', { p_project_id: projectId, p_key: decision.key, p_status: decision.status,
      p_action: decision.action, p_note: decision.note, p_actor: actor }, done),
    review: (projectId, ids, reviewed, actor) => write('competitor_changes_review', { p_project_id: projectId, p_ids: ids, p_reviewed: reviewed, p_actor: actor },
      (data) => z.object({ updated: z.number().int() }).parse(data).updated),
    refreshReport: (projectId) => refreshReport(createSupabaseCompetitorStore(), projectId, Date.now()),
    log: (event, details) => console.log(JSON.stringify({ function: 'competitors', event, ...details })),
  };
}

Deno.serve((request) => handleCompetitors(request, deps()));
