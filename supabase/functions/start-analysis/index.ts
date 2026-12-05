import { z } from 'npm:zod@4.6.7';
import { ClerkConfigurationError, verifyClerkRequest } from '../_shared/clerk.ts';
import { siteScopeEnabled } from '../_shared/start-analysis.ts';
import { getServiceSupabase } from '../_shared/supabase.ts';
import { inngest, inngestEventKeyConfigured } from '../_shared/inngest.ts';
import { dispatchPending } from '../_shared/analysis/dispatch.ts';
import { createSupabaseAnalysisStore } from '../_shared/analysis/supabase-store.ts';
import { handleStartAnalysis, type RunSummary } from './handler.ts';

const requestSchema = z.object({ projectId: z.string().uuid(), scope: z.enum(['homepage', 'site']).optional() }).strict();

const projectSchema = z.object({
  id: z.string().uuid(),
  organization_id: z.string().uuid(),
  domain: z.string().min(1),
  normalized_url: z.string().url(),
  verification_status: z.string(),
  verified_at: z.string().nullable(),
  archived: z.boolean(),
});

const runSchema = z.object({
  id: z.string().uuid(),
  status: z.string(),
  stage: z.string(),
  created_at: z.string(),
});

function log(event: string, details: Record<string, string | number | boolean>) {
  console.log(JSON.stringify({ function: 'start-analysis', event, ...details }));
}

Deno.serve((request) => {
  let client: ReturnType<typeof getServiceSupabase> | undefined;
  const db = () => (client ??= getServiceSupabase());
  const store = createSupabaseAnalysisStore();

  return handleStartAnalysis(request, {
    authenticate: async (req) => {
      try {
        return { ok: true, subject: (await verifyClerkRequest(req)).subject };
      } catch (error) {
        return { ok: false, misconfigured: error instanceof ClerkConfigurationError };
      }
    },
    parseProjectId: (body) => {
      const parsed = requestSchema.safeParse(body);
      return parsed.success ? parsed.data.projectId : null;
    },
    configured: () => ({
      events: inngestEventKeyConfigured(),
      fetching: Boolean(Deno.env.get('FIRECRAWL_API_KEY')?.trim()),
    }),
    siteScopeEnabled: () => siteScopeEnabled(Deno.env.get('ANALYSIS_SITE_SCOPE'), Deno.env.get('SUPABASE_URL')),
    loadProject: async (projectId) => {
      const { data, error } = await db()
        .from('projects')
        .select('id,organization_id,domain,normalized_url,verification_status,verified_at,archived')
        .eq('id', projectId)
        .maybeSingle();
      if (error) return { ok: false };
      if (!data) return { ok: true, project: null };
      const parsed = projectSchema.safeParse(data);
      if (!parsed.success) return { ok: false };
      return {
        ok: true,
        project: {
          organizationId: parsed.data.organization_id,
          domain: parsed.data.domain,
          normalizedUrl: parsed.data.normalized_url,
          verificationStatus: parsed.data.verification_status,
          verifiedAt: parsed.data.verified_at,
          archived: parsed.data.archived,
        },
      };
    },
    loadMembership: async (organizationId, subject) => {
      const { data, error } = await db()
        .from('organization_members')
        .select('role')
        .eq('organization_id', organizationId)
        .eq('user_id', subject)
        .maybeSingle();
      if (error) return { ok: false };
      const parsed = z.object({ role: z.enum(['owner', 'admin', 'editor', 'viewer']) }).nullable().safeParse(data);
      return parsed.success ? { ok: true, membership: parsed.data } : { ok: false };
    },
    createRun: async (projectId, subject, scope) => {
      const { data, error } = await db().rpc('create_analysis_run', {
        p_project_id: projectId,
        p_actor_user_id: subject,
        p_scope: scope,
      });
      if (error) return { ok: false, code: error.code ?? null, message: error.message.slice(0, 300) };
      const parsed = z.object({ run_id: z.string().uuid(), created: z.boolean() }).safeParse(data);
      return parsed.success
        ? { ok: true, runId: parsed.data.run_id, created: parsed.data.created }
        : { ok: false, code: null, message: 'Invalid create_analysis_run response' };
    },
    dispatch: async (runId) => {
      const summary = await dispatchPending(store, (event) => inngest.send(event), runId);
      log('analysis.dispatch.completed', { run_id: runId, ...summary });
    },
    loadRun: async (runId): Promise<RunSummary | null> => {
      const { data, error } = await db()
        .from('analysis_runs')
        .select('id,status,stage,created_at')
        .eq('id', runId)
        .maybeSingle();
      const parsed = runSchema.safeParse(data);
      if (error || !parsed.success) return null;
      return { id: parsed.data.id, status: parsed.data.status, stage: parsed.data.stage, createdAt: parsed.data.created_at };
    },
    log,
  });
});
