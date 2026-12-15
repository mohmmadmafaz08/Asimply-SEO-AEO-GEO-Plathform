// The seo-ai store on the service-role client. Every query is scoped to the authorized project (and, for the Copilot,
// to the signed-in user). bytea values travel as PostgREST hex literals.
import { z } from 'zod';
import type { getServiceSupabase } from '../_shared/supabase.ts';
import { EXECUTION_COLUMNS, executionRowSchema } from '../_shared/wordpress/execution.ts';
import type { GenerationRecord, MessageRecord, Result, SeoAiStore } from './types.ts';

const bytea = (hex: string) => `\\x${hex}`;
const hexOf = (value: unknown) => (typeof value === 'string' ? value.replace(/^\\x/, '') : null);
const ok = <T>(value: T): Result<T> => ({ ok: true, value });
const err = (error: { code?: string } | null): Result<never> => ({ ok: false, code: error?.code ?? null });

const GENERATION_COLUMNS = 'id,kind,subject_key,status,output,sources,evidence_digest,evidence_as_of,prompt_version,provider,model,rejected_items,error_code,created_at,finished_at';
const generationRow = z.object({ id: z.string(), kind: z.enum(['summary', 'copilot', 'optimize', 'strategy', 'plan', 'event', 'recovery', 'competitive']), subject_key: z.string(),
  status: z.enum(['pending', 'succeeded', 'failed']), output: z.record(z.string(), z.unknown()).nullable(), sources: z.array(z.unknown()),
  evidence_digest: z.string(), evidence_as_of: z.string().nullable(), prompt_version: z.string(), provider: z.string(), model: z.string(),
  rejected_items: z.number(), error_code: z.string().nullable(), created_at: z.string(), finished_at: z.string().nullable() });

function toGeneration(data: unknown): GenerationRecord | null {
  const row = generationRow.safeParse(data);
  if (!row.success) return null;
  const r = row.data;
  return { id: r.id, kind: r.kind, subjectKey: r.subject_key, status: r.status, output: r.output, sources: r.sources,
    evidenceDigest: hexOf(r.evidence_digest) ?? '', evidenceAsOf: r.evidence_as_of, promptVersion: r.prompt_version, provider: r.provider,
    model: r.model, rejectedItems: r.rejected_items, errorCode: r.error_code, createdAt: r.created_at, finishedAt: r.finished_at };
}

function withHexKey(row: Record<string, unknown>): Record<string, unknown> {
  const { page_key, ...rest } = row;
  return { ...rest, page_key_hex: hexOf(page_key) };
}

const SUGGESTION_COLUMNS = 'id,kind,action_type,page_key,page_display,current_value,proposed_value,details,status,edited,created_at,updated_at,generation_id';
const TASK_COLUMNS = 'id,source,source_ref,title,action,rationale,evidence,page_display,page_key,priority,effort,horizon,dependencies,expected_outcome,verification_method,notes,status,completion_source,created_at,updated_at,status_changed_at,action_type';

export function createSeoAiStore(db: ReturnType<typeof getServiceSupabase>): SeoAiStore {
  const now = () => new Date().toISOString();
  return {
    loadProject: async (id) => {
      const { data, error } = await db.from('projects').select('id,organization_id,verification_status,archived').eq('id', id).maybeSingle();
      if (error) return err(error);
      const row = z.object({ id: z.string(), organization_id: z.string(), verification_status: z.string(), archived: z.boolean() }).nullable().safeParse(data);
      if (!row.success) return err(null);
      return ok(row.data && { id: row.data.id, organizationId: row.data.organization_id, verificationStatus: row.data.verification_status,
        archived: row.data.archived });
    },
    loadRole: async (organizationId, subject) => {
      const { data, error } = await db.from('organization_members').select('role').eq('organization_id', organizationId).eq('user_id', subject)
        .maybeSingle();
      const row = z.object({ role: z.enum(['owner', 'admin', 'editor', 'viewer']) }).nullable().safeParse(data);
      return error || !row.success ? err(error) : ok(row.data?.role ?? null);
    },
    isAuthorized: async (projectId, config) => {
      const { data, error } = await db.from('ai_project_authorizations').select('project_id').eq('project_id', projectId)
        .eq('provider', config.provider).eq('tier', config.tier).eq('scope', 'local_development').maybeSingle();
      return error ? err(error) : ok(data !== null);
    },
    evidence: async (projectId, pageKey) => {
      const { data, error } = await db.rpc('ai_project_evidence', { p_project_id: projectId, p_page_key: pageKey ? bytea(pageKey) : null });
      return error ? err(error) : ok(data);
    },
    usage: async (projectId) => {
      const { data, error } = await db.rpc('ai_usage', { p_project_id: projectId });
      const row = z.object({ used_project: z.number(), project_limit: z.number(), used_org: z.number(), org_limit: z.number() }).safeParse(data);
      return error || !row.success ? err(error) : ok({ usedProject: row.data.used_project, projectLimit: row.data.project_limit,
        usedOrg: row.data.used_org, orgLimit: row.data.org_limit });
    },
    reserve: async (input) => {
      const { data, error } = await db.rpc('ai_reserve_generation', { p_project_id: input.projectId, p_kind: input.kind,
        p_subject_key: input.subjectKey, p_input_hash: bytea(input.inputHash), p_evidence_digest: bytea(input.evidenceDigest),
        p_evidence_as_of: input.evidenceAsOf, p_prompt_version: input.promptVersion, p_provider: input.provider, p_model: input.model,
        p_actor: input.actor });
      const row = z.object({ status: z.enum(['cached', 'in_flight', 'reserved']), id: z.string() }).safeParse(data);
      return error || !row.success ? err(error) : ok(row.data);
    },
    reserveRetry: async (id) => {
      const { error } = await db.rpc('ai_reserve_retry', { p_generation_id: id });
      return error ? err(error) : ok(null);
    },
    finish: async (id, output, sources, rejected, inputTokens, outputTokens) => {
      const { error } = await db.rpc('ai_finish_generation', { p_generation_id: id, p_output: output, p_sources: sources, p_rejected: rejected,
        p_input_tokens: inputTokens, p_output_tokens: outputTokens });
      return error ? err(error) : ok(null);
    },
    fail: async (id, code, inputTokens, outputTokens) => {
      const { error } = await db.rpc('ai_fail_generation', { p_generation_id: id, p_code: code, p_input_tokens: inputTokens,
        p_output_tokens: outputTokens });
      return error ? err(error) : ok(null);
    },
    generation: async (projectId, id) => {
      const { data, error } = await db.from('ai_generations').select(GENERATION_COLUMNS).eq('project_id', projectId).eq('id', id).maybeSingle();
      if (error) return err(error);
      return data ? (toGeneration(data) ? ok(toGeneration(data)) : err(null)) : ok(null);
    },
    latest: async (projectId, kind, subjectKey) => {
      const { data, error } = await db.from('ai_generations').select(GENERATION_COLUMNS).eq('project_id', projectId).eq('kind', kind)
        .eq('subject_key', subjectKey).eq('status', 'succeeded').order('created_at', { ascending: false }).limit(1).maybeSingle();
      if (error) return err(error);
      return data ? (toGeneration(data) ? ok(toGeneration(data)) : err(null)) : ok(null);
    },
    createConversation: async (project, id, userId, title) => {
      const { error } = await db.from('ai_conversations').insert({ id, project_id: project.id, organization_id: project.organizationId,
        user_id: userId, title });
      return error ? err(error) : ok(null);
    },
    conversation: async (projectId, id, userId) => {
      const { data, error } = await db.from('ai_conversations').select('id,title,updated_at').eq('project_id', projectId).eq('id', id)
        .eq('user_id', userId).maybeSingle();
      if (error) return err(error);
      return ok(data ? { id: String(data.id), title: String(data.title), updatedAt: String(data.updated_at) } : null);
    },
    conversations: async (projectId, userId) => {
      const { data, error } = await db.from('ai_conversations').select('id,title,updated_at').eq('project_id', projectId).eq('user_id', userId)
        .order('updated_at', { ascending: false }).limit(20);
      return error ? err(error) : ok((data ?? []).map((row) => ({ id: String(row.id), title: String(row.title), updatedAt: String(row.updated_at) })));
    },
    messages: async (conversationId, limit) => {
      const { data, error } = await db.from('ai_messages').select('id,role,content,payload,generation_id,created_at')
        .eq('conversation_id', conversationId).order('id', { ascending: false }).limit(limit);
      if (error) return err(error);
      const rows: MessageRecord[] = (data ?? []).map((row) => ({ id: Number(row.id), role: row.role === 'assistant' ? 'assistant' : 'user',
        content: String(row.content), payload: (row.payload ?? null) as Record<string, unknown> | null,
        generationId: (row.generation_id ?? null) as string | null, createdAt: String(row.created_at) }));
      return ok(rows.reverse());
    },
    addMessage: async (conversationId, role, content, payload, generationId) => {
      const { error } = await db.from('ai_messages').insert({ conversation_id: conversationId, role, content, payload, generation_id: generationId });
      if (error) return err(error);
      await db.from('ai_conversations').update({ updated_at: now() }).eq('id', conversationId);
      return ok(null);
    },
    suggestions: async (projectId, pageKey) => {
      let query = db.from('seo_ai_suggestions').select(SUGGESTION_COLUMNS).eq('project_id', projectId).eq('status', 'saved');
      if (pageKey) query = query.eq('page_key', bytea(pageKey));
      const { data, error } = await query.order('updated_at', { ascending: false }).limit(100);
      return error ? err(error) : ok((data ?? []).map((row) => withHexKey(row as Record<string, unknown>)));
    },
    insertSuggestion: async (input) => {
      const { data, error } = await db.from('seo_ai_suggestions').insert({ project_id: input.projectId, organization_id: input.organizationId,
        generation_id: input.generationId, kind: input.kind, action_type: input.actionType, page_key: input.pageKey ? bytea(input.pageKey) : null,
        page_display: input.pageDisplay, current_value: input.currentValue, proposed_value: input.proposedValue, details: input.details,
        edited: input.edited, created_by: input.actor, updated_by: input.actor }).select('id').single();
      return error ? err(error) : ok(String(data.id));
    },
    updateSuggestion: async (projectId, id, changes, actor) => {
      const update: Record<string, unknown> = { updated_by: actor, updated_at: now() };
      if (changes.proposedValue !== undefined) Object.assign(update, { proposed_value: changes.proposedValue, edited: true });
      if (changes.status) update.status = changes.status;
      const { data, error } = await db.from('seo_ai_suggestions').update(update).eq('project_id', projectId).eq('id', id).eq('status', 'saved')
        .select('id');
      return error ? err(error) : ok((data ?? []).length > 0);
    },
    suggestion: async (projectId, id) => {
      const { data, error } = await db.from('seo_ai_suggestions').select(SUGGESTION_COLUMNS).eq('project_id', projectId).eq('id', id).maybeSingle();
      return error ? err(error) : ok(data ? withHexKey(data as Record<string, unknown>) : null);
    },
    recommendation: async (projectId, id) => {
      const { data, error } = await db.from('seo_recommendations')
        .select('id,type,title,explanation,next_action,priority,effort,subject_page,subject_page_display,subject_page_key_hash,audit_page_id')
        .eq('project_id', projectId).eq('id', id).eq('status', 'open').maybeSingle();
      if (error) return err(error);
      if (!data) return ok(null);
      let targetUrl: string | null = null;
      if (data.audit_page_id) {
        const page = await db.from('analysis_pages').select('url').eq('project_id', projectId).eq('id', String(data.audit_page_id)).maybeSingle();
        if (page.error) return err(page.error);
        targetUrl = typeof page.data?.url === 'string' ? page.data.url : null;
      }
      if (!targetUrl && typeof data.subject_page === 'string' && /^https?:\/\//.test(data.subject_page)) targetUrl = data.subject_page;
      return ok({ id: String(data.id), type: String(data.type), title: String(data.title), explanation: data.explanation ?? null,
        nextAction: data.next_action ?? null, priority: String(data.priority), effort: data.effort ?? null, pageDisplay: data.subject_page_display ?? null,
        pageKey: hexOf(data.subject_page_key_hash), targetUrl });
    },
    tasks: async (projectId) => {
      const { data, error } = await db.from('seo_tasks').select(TASK_COLUMNS).eq('project_id', projectId)
        .order('created_at', { ascending: false }).limit(200);
      return error ? err(error) : ok((data ?? []).map((row) => withHexKey(row as Record<string, unknown>)));
    },
    executions: async (projectId) => {
      const { data, error } = await db.from('seo_task_executions').select(EXECUTION_COLUMNS).eq('project_id', projectId).limit(500);
      if (error) return err(error);
      const rows = z.array(executionRowSchema).safeParse(data ?? []);
      return rows.success ? ok(rows.data) : err(null);
    },
    finding: async (projectId, id) => {
      const { data, error } = await db.from('analysis_findings')
        .select('id,run_id,page_id,rule_id,severity,title,description_display,recommendation_display').eq('project_id', projectId).eq('id', id).maybeSingle();
      if (error) return err(error);
      if (!data) return ok(null);
      type PageRow = { url: string; url_display: string | null; url_key_hash: string | null };
      let page: PageRow | null = null;
      if (data.page_id) {
        const loaded = await db.from('analysis_pages').select('url,url_display,url_key_hash').eq('project_id', projectId).eq('id', String(data.page_id)).maybeSingle();
        if (loaded.error) return err(loaded.error);
        page = (loaded.data ?? null) as PageRow | null;
      }
      return ok({ id: String(data.id), runId: String(data.run_id), ruleId: String(data.rule_id), severity: String(data.severity), title: String(data.title),
        description: data.description_display ?? null, recommendation: data.recommendation_display ?? null, pageDisplay: page?.url_display ?? null,
        pageKey: hexOf(page?.url_key_hash), pageUrl: page?.url ?? null });
    },
    event: async (projectId, eventId) => {
      const { data, error } = await db.rpc('seo_event_ai_evidence', { p_project_id: projectId, p_event_id: eventId });
      return error ? err(error) : ok(data ?? null);
    },
    eventTaskCreated: async (projectId, eventId, taskId, actor) => {
      const { error } = await db.rpc('seo_event_task_created', { p_project_id: projectId, p_event_id: eventId, p_task_id: taskId, p_actor: actor });
      return error ? err(error) : ok(null);
    },
    updateEvidence: async (projectId, updateId) => {
      const { data, error } = await db.rpc('seo_update_ai_evidence', { p_project_id: projectId, p_update_id: updateId });
      return error ? err(error) : ok(data ?? null);
    },
    recoveryState: async (projectId, updateId, key) => {
      const { data, error } = await db.from('seo_recovery_items').select('status,action_override').eq('project_id', projectId)
        .eq('update_id', updateId).eq('item_key', key).maybeSingle();
      if (error) return err(error);
      return ok(data ? { status: String(data.status), actionOverride: typeof data.action_override === 'string' ? data.action_override : null } : null);
    },
    recoveryTaskCreated: async (projectId, updateId, key, taskId, actor) => {
      const { error } = await db.rpc('seo_recovery_task_created', { p_project_id: projectId, p_update_id: updateId, p_key: key, p_task_id: taskId, p_actor: actor });
      return error ? err(error) : ok(null);
    },
    competitorEvidence: async (projectId) => {
      const { data, error } = await db.rpc('competitor_ai_evidence', { p_project_id: projectId });
      return error ? err(error) : ok(data ?? null);
    },
    competitorOpportunity: async (projectId, key) => {
      const { data, error } = await db.from('competitor_opportunities').select('item_display,status,action_override').eq('project_id', projectId)
        .eq('item_key', key).eq('detected', true).maybeSingle();
      if (error) return err(error);
      return ok(data ? { item: data.item_display, status: String(data.status), actionOverride: typeof data.action_override === 'string' ? data.action_override : null } : null);
    },
    competitorTaskCreated: async (projectId, key, taskId, actor) => {
      const { error } = await db.rpc('competitor_opportunity_task_created', { p_project_id: projectId, p_key: key, p_task_id: taskId, p_actor: actor });
      return error ? err(error) : ok(null);
    },
    pageUrl: async (projectId, pageKey) => {
      const audit = await db.from('analysis_pages').select('url').eq('project_id', projectId).eq('url_key_hash', bytea(pageKey))
        .order('fetched_at', { ascending: false }).limit(1).maybeSingle();
      if (audit.error) return err(audit.error);
      if (typeof audit.data?.url === 'string') return ok(audit.data.url);
      for (const column of ['page_key_hash', 'key_hash'] as const) {
        const search = await db.from('gsc_dimension_daily').select('key').eq('project_id', projectId).eq('dimension', 'page')
          .eq(column, bytea(pageKey)).limit(1).maybeSingle();
        if (search.error) return err(search.error);
        if (typeof search.data?.key === 'string' && /^https?:\/\//.test(search.data.key)) return ok(search.data.key);
      }
      return ok(null);
    },
    taskEvents: async (projectId, taskId) => {
      const { data, error } = await db.from('seo_task_events').select('id,event,from_status,to_status,completion_source,actor,created_at,details')
        .eq('project_id', projectId).eq('task_id', taskId).order('id').limit(100);
      return error ? err(error) : ok((data ?? []) as Record<string, unknown>[]);
    },
    createTask: async (projectId, task, actor) => {
      const { data, error } = await db.rpc('seo_task_create', { p_project_id: projectId, p_task: task, p_actor: actor });
      const row = z.object({ id: z.string(), created: z.boolean() }).safeParse(data);
      return error || !row.success ? err(error) : ok(row.data);
    },
    updateTask: async (projectId, id, changes, actor) => {
      const { error } = await db.rpc('seo_task_update', { p_task_id: id, p_project_id: projectId, p_changes: changes, p_actor: actor });
      return error ? err(error) : ok(null);
    },
    transitionTask: async (projectId, id, to, actor) => {
      const { data, error } = await db.rpc('seo_task_transition', { p_task_id: id, p_project_id: projectId, p_to: to, p_actor: actor });
      const row = z.object({ status: z.string(), completion_source: z.string().nullable() }).safeParse(data);
      return error || !row.success ? err(error) : ok({ status: row.data.status, completionSource: row.data.completion_source });
    },
  };
}
