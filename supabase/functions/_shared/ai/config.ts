// AI provider configuration (server-side only). Three independent gates must all pass before any project data can be
// sent to a provider:
//   1. AI_PROVIDER names a supported provider, with its key and an explicit AI_MODEL (no model name is built in);
//   2. the unpaid (free) tier, whose terms let the provider use submitted content, runs only on a local Supabase stack
//      with AI_ALLOW_UNPAID_PROVIDER=local, so a copied variable cannot enable it on a hosted project;
//   3. the project itself has a row in ai_project_authorizations for that provider and tier (checked per request by the
//      Edge Function, never by the browser).
// There is no paid tier in this milestone and no fallback from one provider or tier to another.

export type AiTier = 'unpaid';

export type AiConfig = {
  provider: 'gemini';
  tier: AiTier;
  apiKey: string;
  model: string;
  /** Base URL of the Gemini API (v1beta). A local override is honoured only on a local stack, for a fake provider. */
  endpoint: string;
  timeoutMs: number;
};

export type AiAvailability =
  | { status: 'ready'; config: AiConfig }
  | { status: 'disabled' | 'not_configured' | 'blocked'; code: string; reason: string };

const LOCAL_HOSTS = new Set(['kong', 'localhost', '127.0.0.1', 'host.docker.internal']);
const GEMINI_ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta';
const MODEL_ID = /^[a-z0-9][a-z0-9.-]{1,79}$/;

function isLocal(url: string | undefined): boolean {
  if (!url) return false;
  try {
    return LOCAL_HOSTS.has(new URL(url).hostname);
  } catch {
    return false;
  }
}

export function aiAvailability(env: (name: string) => string | undefined): AiAvailability {
  const provider = env('AI_PROVIDER')?.trim().toLowerCase();
  if (!provider || provider === 'off' || provider === 'none') {
    return { status: 'disabled', code: 'AI_DISABLED', reason: 'AI features are switched off on this server.' };
  }
  if (provider !== 'gemini') {
    return { status: 'not_configured', code: 'AI_PROVIDER_UNSUPPORTED', reason: 'The configured AI provider is not supported.' };
  }
  const apiKey = env('GEMINI_API_KEY')?.trim().replace(/^["']|["']$/g, '');
  const model = env('AI_MODEL')?.trim();
  if (!apiKey || !model || !MODEL_ID.test(model)) {
    return { status: 'not_configured', code: 'AI_NOT_CONFIGURED', reason: 'The AI provider key or model is not configured on this server.' };
  }
  const tier = (env('AI_PROVIDER_TIER')?.trim().toLowerCase() || 'unpaid');
  if (tier !== 'unpaid') {
    return { status: 'blocked', code: 'AI_PAID_TIER_NOT_ENABLED', reason: 'Paid AI inference is not enabled.' };
  }
  const supabaseUrl = env('SUPABASE_URL');
  if (env('AI_ALLOW_UNPAID_PROVIDER')?.trim() !== 'local' || !isLocal(supabaseUrl)) {
    return { status: 'blocked', code: 'AI_UNPAID_TIER_BLOCKED',
      reason: 'The free AI tier may only be used for local development; it is blocked on this server.' };
  }
  const override = env('GEMINI_API_BASE_URL')?.trim();
  const endpoint = override && isLocal(override) ? override.replace(/\/+$/, '') : GEMINI_ENDPOINT;
  const timeout = Number(env('AI_TIMEOUT_MS'));
  return {
    status: 'ready',
    config: { provider: 'gemini', tier: 'unpaid', apiKey, model, endpoint,
      timeoutMs: Number.isFinite(timeout) && timeout >= 5_000 && timeout <= 120_000 ? timeout : 60_000 },
  };
}
