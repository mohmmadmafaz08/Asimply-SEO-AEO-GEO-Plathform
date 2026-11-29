export type DbError = { code?: string | null; message: string } | null;
export type DbResult<T> = { data: T | null; error: DbError };

export type ProjectRow = {
  id: string;
  organization_id: string;
  domain: string;
  normalized_url: string;
  verification_status: string;
  verified_at: string | null;
};

export type ChallengeRow = {
  id: string;
  project_id: string;
  method: string;
  status: string;
  token: string;
  attempts: number;
  expires_at: string;
  created_at: string;
};

export type ChallengeAction = {
  projectId: string;
  verificationId: string;
  actorUserId: string;
};

/** Data access used by verify-site. Implemented with the service-role client in index.ts. */
export interface VerificationStore {
  consumeRateLimit(actorUserId: string): Promise<DbResult<boolean>>;
  loadProject(projectId: string): Promise<DbResult<ProjectRow>>;
  loadMemberRole(organizationId: string, actorUserId: string): Promise<DbResult<string>>;
  /** The newest challenge for the project in any status; older ones are superseded. */
  loadLatestChallenge(projectId: string): Promise<DbResult<ChallengeRow>>;
  recordFailure(action: ChallengeAction, reason: string): Promise<{ error: DbError }>;
  /** Marks the challenge verified; also used to record expiry (the RPC rejects expired challenges). */
  complete(action: ChallengeAction): Promise<DbResult<{ verified_at: string }>>;
}
