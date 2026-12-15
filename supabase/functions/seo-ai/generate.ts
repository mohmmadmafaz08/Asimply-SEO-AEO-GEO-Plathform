// The generation pipeline shared by every capability: gates, evidence, cache and limits (one atomic reservation per
// provider attempt), the provider call with at most one retry, schema parsing, server-side validation, storage.
// Logs carry identifiers, codes and token counts only, never prompt or answer text.
import type { AiConfig } from '../_shared/ai/config.ts';
import { buildEvidence, evidenceDigest, evidenceForPrompt, sha256, toHex, type Evidence, type EvidenceItem } from '../_shared/ai/evidence.ts';
import { rawEvidenceSchema } from '../_shared/ai/evidence-schema.ts';
import { addEventEvidence, rawEventSchema } from '../_shared/ai/event-evidence.ts';
import { addCompetitorEvidence, rawCompetitorsSchema } from '../_shared/ai/competitor-evidence.ts';
import { addUpdateEvidence, rawUpdateSchema } from '../_shared/ai/update-evidence.ts';
import { buildPrompt, PROMPT_VERSION } from '../_shared/ai/prompts.ts';
import { AiProviderError } from '../_shared/ai/provider.ts';
import { jsonSchemaFor, OUTPUT_SCHEMAS } from '../_shared/ai/schemas.ts';
import { validateCopilot, validateOptimize, validatePlan, validateStrategy, validateSummary } from '../_shared/ai/validate.ts';
import { validateEvent } from '../_shared/ai/validate-event.ts';
import { validateCompetitive } from '../_shared/ai/validate-competitive.ts';
import { validateRecovery } from '../_shared/ai/validate-recovery.ts';
import { failure, limitFailure, providerCode, providerFailure, unavailable } from './responses.ts';
import type { GenerationKind, GenerationRecord, ProjectRecord, Role, SeoAiDeps } from './types.ts';

export type ProjectContext = { deps: SeoAiDeps; subject: string; project: ProjectRecord; role: Role };
export type GenerationRequest = { kind: GenerationKind; subjectKey: string; pageKey: string | null; eventId?: string | null; updateId?: string | null;
  question?: string;
  history?: { role: 'user' | 'assistant'; content: string }[] };
export type Generated = { ok: true; record: GenerationRecord; cached: boolean } | { ok: false; response: Response };

const MAX_OUTPUT_TOKENS: Record<GenerationKind, number> = { summary: 8192, copilot: 6144, optimize: 8192, strategy: 12288, plan: 12288,
  event: 6144, recovery: 8192, competitive: 12288 };
const SUBJECT_REF: Partial<Record<GenerationKind, string>> = { event: 'E1', recovery: 'U1', competitive: 'CM1' };
const RETRY_CODES = new Set(['AI_TIMEOUT', 'AI_PROVIDER_UNAVAILABLE', 'AI_INVALID_OUTPUT']);

export function sourceView(item: EvidenceItem) {
  return { ref: item.ref, type: item.type, label: item.label, asOf: item.asOf, link: item.link };
}

type Missing = 'event_not_found' | 'update_not_found' | 'no_comparison';

/** Loads and parses the evidence. A malformed evidence document is an error, never silently replaced. With an event,
 * its items are added (subject ref E1); 'event_not_found' when the event is not in this project. With an update, its
 * assessment's items are added (subject ref U1); 'update_not_found' when the project has no assessment of it. For the
 * strategist, the comparison is added (subject ref CM1); 'no_comparison' when no competitor was analysed. */
export async function loadEvidence(context: ProjectContext, pageKey: string | null, eventId: string | null = null,
  updateId: string | null = null, comparison = false): Promise<Evidence | null | Missing> {
  const raw = await context.deps.store.evidence(context.project.id, pageKey);
  if (!raw.ok) return null;
  const parsed = rawEvidenceSchema.safeParse(raw.value);
  if (!parsed.success) return null;
  const evidence = buildEvidence(parsed.data);
  if (updateId) {
    const update = await context.deps.store.updateEvidence(context.project.id, updateId);
    if (!update.ok) return null;
    if (update.value === null) return 'update_not_found';
    const facts = rawUpdateSchema.safeParse(update.value);
    if (!facts.success) return null;
    addUpdateEvidence(evidence, facts.data);
    return evidence;
  }
  if (comparison) {
    const loaded = await context.deps.store.competitorEvidence(context.project.id);
    if (!loaded.ok) return null;
    if (loaded.value === null) return 'no_comparison';
    const facts = rawCompetitorsSchema.safeParse(loaded.value);
    if (!facts.success) return null;
    if (!facts.data.sites.some((site) => !site.own && site.pages_inspected > 0)) return 'no_comparison';
    addCompetitorEvidence(evidence, facts.data);
    return evidence;
  }
  if (!eventId) return evidence;
  const event = await context.deps.store.event(context.project.id, eventId);
  if (!event.ok) return null;
  if (event.value === null) return 'event_not_found';
  const facts = rawEventSchema.safeParse(event.value);
  if (!facts.success) return null;
  addEventEvidence(evidence, facts.data);
  return evidence;
}

async function gates(context: ProjectContext): Promise<{ ok: true; config: AiConfig } | { ok: false; response: Response }> {
  const availability = context.deps.availability();
  if (availability.status !== 'ready') return { ok: false, response: failure(503, availability.code, availability.reason) };
  if (context.project.verificationStatus !== 'verified' || context.project.archived) {
    return { ok: false, response: failure(409, 'PROJECT_NOT_VERIFIED', 'AI features need a verified, active website project.') };
  }
  const authorized = await context.deps.store.isAuthorized(context.project.id, availability.config);
  if (!authorized.ok) return { ok: false, response: unavailable('check the AI authorization') };
  if (!authorized.value) {
    return { ok: false, response: failure(403, 'AI_PROJECT_NOT_AUTHORIZED',
      'This project is not authorized to send data to the configured AI provider.') };
  }
  return { ok: true, config: availability.config };
}

function validated(kind: GenerationKind, parsed: unknown, evidence: Evidence, pageKey: string | null) {
  switch (kind) {
    case 'summary': return validateSummary(parsed as never, evidence);
    case 'copilot': return validateCopilot(parsed as never, evidence);
    case 'strategy': return validateStrategy(parsed as never, evidence);
    case 'plan': return validatePlan(parsed as never, evidence);
    case 'optimize': return validateOptimize(parsed as never, evidence, evidence.pages.get(pageKey ?? '')!);
    case 'event': return validateEvent(parsed as never, evidence, 'E1');
    case 'recovery': return validateRecovery(parsed as never, evidence);
    case 'competitive': return validateCompetitive(parsed as never, evidence);
  }
}

type Attempt = { ok: true; value: unknown } | { ok: false; code: string };

async function attempt(context: ProjectContext, config: AiConfig, kind: GenerationKind, prompt: { system: string; prompt: string },
  tokens: { input: number; output: number }): Promise<Attempt> {
  try {
    const response = await context.deps.provider(config).generate({ ...prompt, jsonSchema: jsonSchemaFor(kind),
      maxOutputTokens: MAX_OUTPUT_TOKENS[kind], temperature: 0.3 });
    tokens.input += response.inputTokens ?? 0;
    tokens.output += response.outputTokens ?? 0;
    let json: unknown;
    try {
      json = JSON.parse(response.text);
    } catch {
      return { ok: false, code: 'AI_INVALID_OUTPUT' };
    }
    const parsed = OUTPUT_SCHEMAS[kind].safeParse(json);
    return parsed.success ? { ok: true, value: parsed.data } : { ok: false, code: 'AI_INVALID_OUTPUT' };
  } catch (error) {
    if (error instanceof AiProviderError) {
      tokens.input += error.tokens.input ?? 0;
      tokens.output += error.tokens.output ?? 0;
    }
    return { ok: false, code: providerCode(error) };
  }
}

export async function generate(context: ProjectContext, request: GenerationRequest): Promise<Generated> {
  const gate = await gates(context);
  if (!gate.ok) return gate;
  const { config } = gate;
  const store = context.deps.store;
  const evidence = await loadEvidence(context, request.pageKey, request.kind === 'event' ? request.eventId ?? null : null,
    request.kind === 'recovery' ? request.updateId ?? null : null, request.kind === 'competitive');
  if (evidence === 'event_not_found') return { ok: false, response: failure(404, 'EVENT_NOT_FOUND', 'This alert does not exist in the project.') };
  if (evidence === 'update_not_found') {
    return { ok: false, response: failure(404, 'UPDATE_NOT_ASSESSED', 'This update has not been assessed for the project yet.') };
  }
  if (evidence === 'no_comparison') {
    return { ok: false, response: failure(404, 'COMPETITORS_NOT_ANALYSED', 'Analyse at least one competitor before asking for a strategy.') };
  }
  if (!evidence) return { ok: false, response: unavailable('load the project evidence') };
  const page = request.pageKey ? evidence.pages.get(request.pageKey) : undefined;
  if (request.kind === 'optimize' && !page) {
    return { ok: false, response: failure(404, 'PAGE_NOT_IN_AUDIT', 'This page is not part of the latest Website Audit.') };
  }

  const evidenceJson = evidenceForPrompt(evidence);
  const prompt = buildPrompt({ kind: request.kind, evidenceJson, limitations: evidence.limitations, question: request.question,
    history: request.history, subjectRef: SUBJECT_REF[request.kind] ?? page?.ref });
  const inputHash = toHex(await sha256(JSON.stringify([request.kind, request.subjectKey, PROMPT_VERSION, config.provider, config.model,
    prompt.system, prompt.prompt])));
  const reservation = await store.reserve({ projectId: context.project.id, kind: request.kind, subjectKey: request.subjectKey, inputHash,
    evidenceDigest: toHex(await evidenceDigest(evidence)), evidenceAsOf: evidence.asOf, promptVersion: PROMPT_VERSION,
    provider: config.provider, model: config.model, actor: context.subject });
  if (!reservation.ok) return { ok: false, response: limitFailure(reservation.code) ?? unavailable('reserve the AI request') };
  if (reservation.value.status === 'in_flight') {
    return { ok: false, response: failure(409, 'AI_IN_FLIGHT', 'The same request is already running. Try again in a moment.') };
  }
  if (reservation.value.status === 'cached') {
    const cached = await store.generation(context.project.id, reservation.value.id);
    return cached.ok && cached.value ? { ok: true, record: cached.value, cached: true }
      : { ok: false, response: unavailable('load the stored AI result') };
  }

  const id = reservation.value.id;
  const tokens = { input: 0, output: 0 };
  let result = await attempt(context, config, request.kind, prompt, tokens);
  if (!result.ok && RETRY_CODES.has(result.code)) {
    const retry = await store.reserveRetry(id);
    if (retry.ok) result = await attempt(context, config, request.kind, prompt, tokens);
    else if (limitFailure(retry.code)) {
      await store.fail(id, result.code, tokens.input, tokens.output);
      return { ok: false, response: limitFailure(retry.code)! };
    }
  }
  if (!result.ok) {
    await store.fail(id, result.code, tokens.input, tokens.output);
    context.deps.log('generation_failed', { kind: request.kind, code: result.code, input_tokens: tokens.input, output_tokens: tokens.output });
    return { ok: false, response: providerFailure(result.code) };
  }

  const checked = validated(request.kind, result.value, evidence, request.pageKey);
  const output = { ...checked.output, limitations: evidence.limitations, ...(page ? { page: { key: page.key, ref: page.ref, url: page.url } } : {}) };
  const sources = checked.sources.map(sourceView);
  const rejected = checked.output.validation.rejected;
  const finished = await store.finish(id, output, sources, rejected, tokens.input, tokens.output);
  if (!finished.ok) return { ok: false, response: unavailable('store the AI result') };
  context.deps.log('generation_succeeded', { kind: request.kind, rejected, input_tokens: tokens.input, output_tokens: tokens.output });
  const stored = await store.generation(context.project.id, id);
  return stored.ok && stored.value ? { ok: true, record: stored.value, cached: false } : { ok: false, response: unavailable('load the AI result') };
}

/**
 * The stored result with a staleness flag: stale when the evidence changed since it was generated, or when it was made
 * with an earlier prompt or validation version (PROMPT_VERSION), whose checks may differ from the current ones.
 */
export async function withStaleness(context: ProjectContext, record: GenerationRecord, pageKey: string | null, eventId: string | null = null,
  updateId: string | null = null) {
  if (record.promptVersion !== PROMPT_VERSION) return { ...record, stale: true };
  const evidence = await loadEvidence(context, pageKey, eventId, record.kind === 'recovery' ? updateId : null, record.kind === 'competitive');
  const stale = evidence && typeof evidence !== 'string' ? toHex(await evidenceDigest(evidence)) !== record.evidenceDigest : null;
  return { ...record, stale };
}
