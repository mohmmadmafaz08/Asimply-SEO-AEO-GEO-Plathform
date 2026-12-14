import { z } from 'zod';
import { ClerkConfigurationError, verifyClerkRequest } from '../_shared/clerk.ts';
import { inngest, inngestEventKeyConfigured } from '../_shared/inngest.ts';
import { getServiceSupabase } from '../_shared/supabase.ts';
import { googleConfig } from '../_shared/seo/google/config.ts';
import { exchangeCode, refreshAccessToken, revokeToken } from '../_shared/seo/google/oauth.ts';
import { SearchConsoleClient } from '../_shared/seo/google/search-console.ts';
import { inspectUrl } from '../_shared/seo/google/url-inspection.ts';
import { refreshInsights } from '../_shared/seo/insights/refresh.ts';
import { createSupabaseInsightsStore } from '../_shared/seo/insights/supabase-store.ts';
import { runMonitoring } from '../_shared/seo/monitoring/run.ts';
import { createSupabaseMonitoringStore } from '../_shared/seo/monitoring/supabase-store.ts';
import { gscSyncEvent } from '../_shared/seo/sync/events.ts';
import { runImpact } from '../_shared/seo/updates/impact/run.ts';
import { pacificDate } from '../_shared/seo/updates/parse.ts';
import { createSupabaseImpactStore } from '../_shared/seo/updates/supabase-store.ts';
import { importTokenKey, toPgBytea } from '../_shared/seo/token-crypto.ts';
import { handleSearchConsole } from './handler.ts';
import type { ConnectionRecord, SearchConsoleDeps } from './types.ts';

const http = { fetch: (input: RequestInfo | URL, init?: RequestInit) => fetch(input, init), sleep: (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms)) };

const projectSchema = z.object({ id: z.string().uuid(), organization_id: z.string().uuid(), normalized_url: z.string().url(),
  verification_status: z.string(), archived: z.boolean() });
const connectionSchema = z.object({ id: z.string().uuid(), status: z.enum(['authorized', 'active', 'reauth_required', 'disconnected']),
  property_url: z.string().nullable(), granted_scope: z.string().nullable(), refresh_token_ciphertext: z.string().nullable(), refresh_token_nonce: z.string().nullable(),
  key_version: z.number().int().nullable() });
const consumedSchema = z.union([
  z.object({ status: z.enum(['unknown', 'expired', 'other_user']) }),
  z.object({ status: z.literal('ok'), project_id: z.string().uuid(), organization_id: z.string().uuid(), code_verifier: z.string(),
    redirect_uri: z.string() }),
]);

const urlRow = z.object({ url: z.string().url() }).nullable();

/** A lowercase hex digest (validated by the handler) as a PostgREST bytea literal. */
function hexBytea(hex: string): string {
  return `\\x${hex}`;
}

function log(event: string, details: Record<string, string | number | boolean>) {
  console.log(JSON.stringify({ function: 'search-console', event, ...details }));
}

function deps(): SearchConsoleDeps {
  const db = getServiceSupabase();
  const now = () => new Date().toISOString();
  return {
    authenticate: async (request) => {
      try {
        return { ok: true, subject: (await verifyClerkRequest(request)).subject };
      } catch (error) {
        return { ok: false, misconfigured: error instanceof ClerkConfigurationError };
      }
    },
    config: () => googleConfig((name) => Deno.env.get(name)),
    eventsConfigured: inngestEventKeyConfigured,
    importKey: (config) => importTokenKey(config.encryptionKey),
    now: () => Date.now(),
    loadProject: async (projectId) => {
      const { data, error } = await db.from('projects').select('id,organization_id,normalized_url,verification_status,archived')
        .eq('id', projectId).maybeSingle();
      if (error) return { ok: false };
      if (!data) return { ok: true, value: null };
      const row = projectSchema.safeParse(data);
      return row.success ? { ok: true, value: { id: row.data.id, organizationId: row.data.organization_id,
        normalizedUrl: row.data.normalized_url, verificationStatus: row.data.verification_status, archived: row.data.archived } } : { ok: false };
    },
    loadRole: async (organizationId, subject) => {
      const { data, error } = await db.from('organization_members').select('role').eq('organization_id', organizationId)
        .eq('user_id', subject).maybeSingle();
      const row = z.object({ role: z.enum(['owner', 'admin', 'editor', 'viewer']) }).nullable().safeParse(data);
      return error || !row.success ? { ok: false } : { ok: true, value: row.data?.role ?? null };
    },
    loadConnection: async (projectId) => {
      const { data, error } = await db.from('gsc_connections')
        .select('id,status,property_url,granted_scope,refresh_token_ciphertext,refresh_token_nonce,key_version').eq('project_id', projectId)
        .maybeSingle();
      if (error) return { ok: false };
      if (!data) return { ok: true, value: null };
      const row = connectionSchema.safeParse(data);
      if (!row.success) return { ok: false };
      const value: ConnectionRecord = { id: row.data.id, status: row.data.status, propertyUrl: row.data.property_url,
        scope: row.data.granted_scope, ciphertext: row.data.refresh_token_ciphertext, nonce: row.data.refresh_token_nonce, keyVersion: row.data.key_version };
      return { ok: true, value };
    },
    saveState: async (state) => {
      const { error } = await db.from('gsc_oauth_states').insert({ project_id: state.projectId, organization_id: state.organizationId,
        user_id: state.userId, state_hash: toPgBytea(state.stateHash), code_verifier: state.codeVerifier, redirect_uri: state.redirectUri,
        expires_at: state.expiresAt });
      return error ? { ok: false } : { ok: true, value: null };
    },
    consumeState: async (stateHash, subject) => {
      const { data, error } = await db.rpc('seo_consume_oauth_state', { p_state_hash: toPgBytea(stateHash), p_user_id: subject });
      const row = consumedSchema.safeParse(data);
      if (error || !row.success) return { ok: false };
      return { ok: true, value: row.data.status === 'ok' ? { status: 'ok', projectId: row.data.project_id,
        organizationId: row.data.organization_id, codeVerifier: row.data.code_verifier, redirectUri: row.data.redirect_uri }
        : { status: row.data.status } };
    },
    saveAuthorization: async (input) => {
      // Property columns are left as they are: a reconnect keeps the previous property until the user changes it.
      const { error } = await db.from('gsc_connections').upsert({ id: input.connectionId, project_id: input.projectId,
        organization_id: input.organizationId, status: 'authorized', granted_scope: input.scope,
        refresh_token_ciphertext: toPgBytea(input.ciphertext), refresh_token_nonce: toPgBytea(input.nonce), key_version: input.keyVersion,
        connected_by: input.subject, connected_at: now(), last_error_code: null, last_error_at: null, disconnected_at: null,
        updated_at: now() }, { onConflict: 'project_id' });
      return error ? { ok: false } : { ok: true, value: null };
    },
    selectProperty: async (projectId, property) => {
      const { data, error } = await db.rpc('seo_select_property', { p_project_id: projectId, p_property_url: property.url,
        p_property_type: property.type, p_permission_level: property.permissionLevel });
      const row = z.object({ changed: z.boolean() }).safeParse(data);
      return error || !row.success ? { ok: false, code: error?.code ?? null } : { ok: true, value: { changed: row.data.changed } };
    },
    requireReauthorization: async (projectId, code) => {
      await db.from('gsc_connections').update({ status: 'reauth_required', refresh_token_ciphertext: null, refresh_token_nonce: null,
        key_version: null, last_error_code: code, last_error_at: now(), updated_at: now() }).eq('project_id', projectId)
        .in('status', ['active', 'authorized']);
    },
    createSyncRun: async (projectId, subject, trigger) => {
      const { data, error } = await db.rpc('seo_create_sync_run', { p_project_id: projectId, p_actor: subject, p_trigger: trigger });
      const row = z.object({ run_id: z.string().uuid(), created: z.boolean() }).safeParse(data);
      if (error || !row.success) return { ok: false, code: error?.code ?? null };
      return { ok: true, value: { runId: row.data.run_id, created: row.data.created } };
    },
    dispatchSync: async (runId, projectId) => {
      await inngest.send(gscSyncEvent(runId, projectId));
    },
    failSyncRun: async (runId, code, message) => {
      await db.from('gsc_sync_runs').update({ status: 'failed', error_code: code, error_message: message, finished_at: now() })
        .eq('id', runId).in('status', ['queued', 'running']);
    },
    disconnect: async (projectId, deleteData) => {
      const { data, error } = await db.rpc('seo_disconnect', { p_project_id: projectId, p_delete_data: deleteData });
      const row = z.object({ status: z.string(), rows_deleted: z.number().optional() }).safeParse(data);
      return error || !row.success ? { ok: false } : { ok: true, value: { status: row.data.status, rowsDeleted: row.data.rows_deleted ?? 0 } };
    },
    lastInsightsAt: async (projectId) => {
      const { data } = await db.from('seo_insight_state').select('generated_at').eq('project_id', projectId).maybeSingle();
      return z.object({ generated_at: z.string() }).nullable().catch(null).parse(data)?.generated_at ?? null;
    },
    refreshInsights: (projectId) => refreshInsights(createSupabaseInsightsStore(), projectId),
    resolvePageUrl: async (projectId, pageKey) => {
      const key = hexBytea(pageKey);
      const audit = await db.from('analysis_pages').select('url').eq('project_id', projectId).eq('url_key_hash', key)
        .order('fetched_at', { ascending: false }).limit(1).maybeSingle();
      if (audit.error) return { ok: false };
      const auditUrl = urlRow.safeParse(audit.data);
      if (auditUrl.success && auditUrl.data) return { ok: true, value: auditUrl.data.url };
      for (const column of ['page_key_hash', 'key_hash'] as const) {
        const search = await db.from('gsc_dimension_daily').select('key').eq('project_id', projectId).eq('dimension', 'page')
          .eq(column, key).limit(1).maybeSingle();
        if (search.error) return { ok: false };
        const row = z.object({ key: z.string().url() }).nullable().safeParse(search.data);
        if (row.success && row.data) return { ok: true, value: row.data.key };
      }
      return { ok: true, value: null };
    },
    reserveInspection: async (projectId, pageKey, force) => {
      const { data, error } = await db.rpc('seo_reserve_inspection', { p_project_id: projectId, p_page_key: hexBytea(pageKey), p_force: force });
      const row = z.object({ reserved: z.boolean(), inspected_at: z.string().nullable().optional() }).safeParse(data);
      if (error || !row.success) return { ok: false, code: error?.code ?? null };
      return { ok: true, value: { reserved: row.data.reserved, inspectedAt: row.data.inspected_at ?? null } };
    },
    storeInspection: async (projectId, pageKey, subject, result) => {
      const { error } = await db.rpc('seo_store_inspection', { p_project_id: projectId, p_page_key: hexBytea(pageKey), p_actor: subject,
        p_result: result });
      return error ? { ok: false, code: error.code ?? null } : { ok: true, value: null };
    },
    inspectionFailed: async (projectId, pageKey, code) => {
      await db.rpc('seo_inspection_failed', { p_project_id: projectId, p_page_key: hexBytea(pageKey), p_code: code });
    },
    saveSettings: async (projectId, thresholds, subject) => {
      const { error } = await db.rpc('seo_save_settings', { p_project_id: projectId, p_thresholds: thresholds, p_actor: subject });
      return error ? { ok: false, code: error.code ?? null } : { ok: true, value: null };
    },
    saveMonitoring: async (projectId, input, subject) => {
      const { error } = await db.rpc('seo_save_monitoring', { p_project_id: projectId, p_enabled: input.enabled, p_frequency: input.frequency,
        p_thresholds: input.thresholds, p_actor: subject });
      return error ? { ok: false, code: error.code ?? null } : { ok: true, value: null };
    },
    setEventStatus: async (projectId, eventId, status, subject, note) => {
      const { data, error } = await db.rpc('seo_event_set_status', { p_project_id: projectId, p_event_id: eventId, p_status: status,
        p_actor: subject, p_note: note });
      if (error) return { ok: false, code: error.code ?? null };
      return { ok: true, value: { changed: z.object({ changed: z.boolean() }).parse(data).changed } };
    },
    reserveEvaluation: async (projectId, intervalSeconds) => {
      const { data, error } = await db.rpc('seo_monitoring_reserve', { p_project_id: projectId, p_interval_seconds: intervalSeconds });
      const row = z.object({ reserved: z.boolean(), token: z.string().uuid().nullable().optional() }).safeParse(data);
      if (error || !row.success) return { ok: false, code: error?.code ?? null };
      return { ok: true, value: { reserved: row.data.reserved, token: row.data.token ?? null } };
    },
    releaseEvaluation: async (projectId, token) => {
      await db.rpc('seo_monitoring_release', { p_project_id: projectId, p_token: token });
    },
    evaluateMonitoring: (projectId) => runMonitoring(createSupabaseMonitoringStore(), projectId),
    reserveAssessment: async (projectId, intervalSeconds) => {
      const { data, error } = await db.rpc('seo_impact_reserve', { p_project_id: projectId, p_interval_seconds: intervalSeconds });
      const row = z.object({ reserved: z.boolean(), token: z.string().uuid().nullable().optional() }).safeParse(data);
      if (error || !row.success) return { ok: false, code: error?.code ?? null };
      return { ok: true, value: { reserved: row.data.reserved, token: row.data.token ?? null } };
    },
    releaseAssessment: async (projectId, token) => {
      await db.rpc('seo_impact_release', { p_project_id: projectId, p_token: token });
    },
    assessUpdates: (projectId) => runImpact(createSupabaseImpactStore(), projectId, pacificDate(new Date().toISOString())),
    saveRecoveryItem: async (projectId, input, subject) => {
      const { error } = await db.rpc('seo_recovery_item_save', { p_project_id: projectId, p_update_id: input.updateId, p_key: input.key,
        p_status: input.status, p_action: input.actionText ?? null, p_note: input.note ?? null, p_actor: subject });
      return error ? { ok: false, code: error.code ?? null } : { ok: true, value: null };
    },
    exchangeCode: (config, code, verifier, redirectUri) => exchangeCode(http, config, code, verifier, redirectUri),
    refreshAccessToken: (config, token) => refreshAccessToken(http, config, token),
    revokeToken: (config, token) => revokeToken(http, config, token),
    listSites: (config, accessToken) => new SearchConsoleClient(http, config.endpoints.api, accessToken).listSites(),
    inspectUrl: (config, accessToken, siteUrl, pageUrl) => inspectUrl(http, config.endpoints.inspection, accessToken, siteUrl, pageUrl),
    log,
  };
}

Deno.serve((request) => handleSearchConsole(request, deps()));
