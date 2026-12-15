// Dependencies of the seo-ai function, injected so the handler is tested without Clerk, a provider or a database.
import type { AiAvailability, AiConfig } from '../_shared/ai/config.ts';
import type { AiProvider } from '../_shared/ai/provider.ts';
import type { ExecutionRow } from '../_shared/wordpress/execution.ts';

export type Role = 'owner' | 'admin' | 'editor' | 'viewer';
const EDITOR_ROLES: readonly Role[] = ['owner', 'admin', 'editor'];
export const canEdit = (role: Role) => EDITOR_ROLES.includes(role);
export type GenerationKind = 'summary' | 'copilot' | 'optimize' | 'strategy' | 'plan' | 'event' | 'recovery' | 'competitive';
export type Result<T> = { ok: true; value: T } | { ok: false; code?: string | null };

export type ProjectRecord = { id: string; organizationId: string; verificationStatus: string; archived: boolean };
export type Usage = { usedProject: number; projectLimit: number; usedOrg: number; orgLimit: number };

export type GenerationRecord = {
  id: string; kind: GenerationKind; subjectKey: string; status: 'pending' | 'succeeded' | 'failed';
  output: Record<string, unknown> | null; sources: unknown[]; evidenceDigest: string; evidenceAsOf: string | null;
  promptVersion: string; provider: string; model: string; rejectedItems: number; errorCode: string | null;
  createdAt: string; finishedAt: string | null;
};

export type ReserveInput = { projectId: string; kind: GenerationKind; subjectKey: string; inputHash: string; evidenceDigest: string;
  evidenceAsOf: string | null; promptVersion: string; provider: string; model: string; actor: string };
export type Reservation = { status: 'cached' | 'in_flight' | 'reserved'; id: string };

export type MessageRecord = { id: number; role: 'user' | 'assistant'; content: string; payload: Record<string, unknown> | null;
  generationId: string | null; createdAt: string };
export type ConversationRecord = { id: string; title: string; updatedAt: string };

export type SuggestionInsert = { projectId: string; organizationId: string; generationId: string; kind: string; actionType: string | null;
  pageKey: string | null; pageDisplay: string | null; currentValue: string | null; proposedValue: string; details: Record<string, unknown>;
  edited: boolean; actor: string };

export type RecommendationRecord = { id: string; type: string; title: string; explanation: string | null; nextAction: string | null; priority: string;
  effort: string | null; pageDisplay: string | null; pageKey: string | null; /** The audited page's original URL (service only). */ targetUrl: string | null };

/** An audit finding with its page (original URL: service only, used as an executable task's target). */
export type FindingRecord = { id: string; runId: string; ruleId: string; severity: string; title: string; description: string | null;
  recommendation: string | null; pageDisplay: string | null; pageKey: string | null; pageUrl: string | null };

export interface SeoAiStore {
  loadProject(id: string): Promise<Result<ProjectRecord | null>>;
  loadRole(organizationId: string, subject: string): Promise<Result<Role | null>>;
  isAuthorized(projectId: string, config: Pick<AiConfig, 'provider' | 'tier'>): Promise<Result<boolean>>;
  evidence(projectId: string, pageKey: string | null): Promise<Result<unknown>>;
  usage(projectId: string): Promise<Result<Usage>>;
  reserve(input: ReserveInput): Promise<Result<Reservation>>;
  reserveRetry(id: string): Promise<Result<null>>;
  finish(id: string, output: Record<string, unknown>, sources: unknown[], rejected: number, inputTokens: number, outputTokens: number): Promise<Result<null>>;
  fail(id: string, code: string, inputTokens: number, outputTokens: number): Promise<Result<null>>;
  generation(projectId: string, id: string): Promise<Result<GenerationRecord | null>>;
  latest(projectId: string, kind: GenerationKind, subjectKey: string): Promise<Result<GenerationRecord | null>>;
  createConversation(project: ProjectRecord, id: string, userId: string, title: string): Promise<Result<null>>;
  conversation(projectId: string, id: string, userId: string): Promise<Result<ConversationRecord | null>>;
  conversations(projectId: string, userId: string): Promise<Result<ConversationRecord[]>>;
  messages(conversationId: string, limit: number): Promise<Result<MessageRecord[]>>;
  addMessage(conversationId: string, role: 'user' | 'assistant', content: string, payload: Record<string, unknown> | null,
    generationId: string | null): Promise<Result<null>>;
  suggestions(projectId: string, pageKey: string | null): Promise<Result<Record<string, unknown>[]>>;
  insertSuggestion(input: SuggestionInsert): Promise<Result<string>>;
  updateSuggestion(projectId: string, id: string, changes: { proposedValue?: string; status?: 'saved' | 'dismissed' }, actor: string): Promise<Result<boolean>>;
  suggestion(projectId: string, id: string): Promise<Result<Record<string, unknown> | null>>;
  recommendation(projectId: string, id: string): Promise<Result<RecommendationRecord | null>>;
  tasks(projectId: string): Promise<Result<Record<string, unknown>[]>>;
  /** Execution rows of the project's executable tasks (M6). */
  executions(projectId: string): Promise<Result<ExecutionRow[]>>;
  finding(projectId: string, id: string): Promise<Result<FindingRecord | null>>;
  /** The original URL of a page key: the latest audited page, else the Search Console page. */
  pageUrl(projectId: string, pageKey: string): Promise<Result<string | null>>;
  taskEvents(projectId: string, taskId: string): Promise<Result<Record<string, unknown>[]>>;
  createTask(projectId: string, task: Record<string, unknown>, actor: string): Promise<Result<{ id: string; created: boolean }>>;
  /** A performance event's masked facts and evidence (public.seo_event_ai_evidence), or null when not in the project. */
  event(projectId: string, eventId: string): Promise<Result<unknown>>;
  /** Links a task to its event (idempotent; a new event moves to investigating). */
  eventTaskCreated(projectId: string, eventId: string, taskId: string, actor: string): Promise<Result<null>>;
  /** An official update with this project's masked assessment (public.seo_update_ai_evidence), or null when not assessed. */
  updateEvidence(projectId: string, updateId: string): Promise<Result<unknown>>;
  /** The team's decision on a recovery recommendation (status and edited action), or null. */
  recoveryState(projectId: string, updateId: string, key: string): Promise<Result<{ status: string; actionOverride: string | null } | null>>;
  /** Links a task to its recovery recommendation (idempotent). */
  recoveryTaskCreated(projectId: string, updateId: string, key: string, taskId: string, actor: string): Promise<Result<null>>;
  /** The masked comparison for the Competitive Strategist (public.competitor_ai_evidence), or null when nothing was analysed. */
  competitorEvidence(projectId: string): Promise<Result<unknown>>;
  /** A competitor opportunity that is still detected, with the team's decision, or null. */
  competitorOpportunity(projectId: string, key: string): Promise<Result<{ item: unknown; status: string; actionOverride: string | null } | null>>;
  /** Links a task to its competitor opportunity (idempotent). */
  competitorTaskCreated(projectId: string, key: string, taskId: string, actor: string): Promise<Result<null>>;
  updateTask(projectId: string, id: string, changes: Record<string, unknown>, actor: string): Promise<Result<null>>;
  transitionTask(projectId: string, id: string, to: string, actor: string): Promise<Result<{ status: string; completionSource: string | null }>>;
}

export type SeoAiDeps = {
  authenticate(request: Request): Promise<{ ok: true; subject: string } | { ok: false; misconfigured: boolean }>;
  availability(): AiAvailability;
  provider(config: AiConfig): AiProvider;
  store: SeoAiStore;
  log(event: string, details: Record<string, string | number | boolean | null>): void;
};
