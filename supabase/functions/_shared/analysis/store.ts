import type { Finding } from './rules.ts';
import type { PageSnapshot } from './snapshot.ts';

export type RunStatus = 'queued' | 'running' | 'succeeded' | 'failed';
export type RunStage = 'queued' | 'fetching' | 'analysing' | 'saving' | 'completed' | 'failed';

export type RunTarget = {
  runId: string;
  projectId: string;
  organizationId: string;
  domain: string;
  normalizedUrl: string;
  verified: boolean;
  archived: boolean;
};

/** Thrown when a run is already finished (for example ended by the stale-run reaper). */
export class RunFinishedError extends Error {
  constructor(message = 'Analysis run already finished') {
    super(message);
    this.name = 'RunFinishedError';
  }
}

export type DispatchRow = {
  outboxId: string;
  runId: string;
  projectId: string;
  eventName: string;
  eventId: string;
  attempts: number;
};

/** Backend data access for analysis runs. Implemented with the service-role client. */
export interface AnalysisStore {
  transition(runId: string, status: RunStatus, stage: RunStage, errorCode?: string, errorMessage?: string): Promise<void>;
  loadTarget(runId: string): Promise<RunTarget>;
  findPage(runId: string, url: string): Promise<{ id: string; snapshot: PageSnapshot } | null>;
  savePage(runId: string, url: string, snapshot: PageSnapshot, creditsUsed: number | null, usageKey: string): Promise<string>;
  recordFailedRequest(runId: string, usageKey: string): Promise<void>;
  replaceFindings(runId: string, pageId: string, findings: Finding[]): Promise<number>;
  claimDispatches(runId?: string): Promise<DispatchRow[]>;
  settleDispatch(outboxId: string, sent: boolean, error?: string): Promise<void>;
  failStaleRuns(): Promise<number>;
}
