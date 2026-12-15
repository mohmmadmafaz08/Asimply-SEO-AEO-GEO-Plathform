// Dependencies of the competitors function, injected so the handler is tested without Clerk, Inngest or a database.
export type Role = 'owner' | 'admin' | 'editor' | 'viewer';
export type Result<T> = { ok: true; value: T } | { ok: false; code?: string | null };
export type ProjectRecord = { id: string; organizationId: string; domain: string; verificationStatus: string; archived: boolean };
export type NewCompetitor = { domain: string; host: string; name: string | null; note: string | null; relevance: string; source: 'business_context' | 'manual' };
export type Decision = { key: string; status: 'open' | 'dismissed'; action: string | null; note: string | null };

export type CompetitorsDeps = {
  authenticate(request: Request): Promise<{ ok: true; subject: string } | { ok: false; misconfigured: boolean }>;
  /** Whether this server may read competitor websites (enabled.ts). */
  enabled(): boolean;
  eventsConfigured(): boolean;
  loadProject(id: string): Promise<Result<ProjectRecord | null>>;
  loadRole(organizationId: string, subject: string): Promise<Result<Role | null>>;
  /** The competitor addresses written in the business context. */
  contextCompetitors(projectId: string): Promise<string[]>;
  add(projectId: string, competitor: NewCompetitor, actor: string): Promise<Result<string>>;
  update(projectId: string, id: string, changes: Record<string, unknown>, actor: string): Promise<Result<null>>;
  remove(projectId: string, id: string, actor: string): Promise<Result<null>>;
  schedule(projectId: string, frequency: string, actor: string): Promise<Result<null>>;
  createRun(projectId: string, refresh: boolean, actor: string): Promise<Result<{ id: string; created: boolean }>>;
  dispatch(runId: string, projectId: string): Promise<void>;
  failRun(runId: string, code: string): Promise<void>;
  decide(projectId: string, decision: Decision, actor: string): Promise<Result<null>>;
  review(projectId: string, ids: string[] | null, reviewed: boolean, actor: string): Promise<Result<number>>;
  refreshReport(projectId: string): Promise<unknown>;
  log(event: string, details: Record<string, string | number | boolean>): void;
};
