// Dependencies of the search-console function, injected so the handler is tested without Google, Clerk or a database.
import type { GoogleConfig } from '../_shared/seo/google/config.ts';
import type { TokenResponse } from '../_shared/seo/google/oauth.ts';
import type { InspectionResult } from '../_shared/seo/google/url-inspection.ts';
import type { ThresholdOverrides } from '../_shared/seo/insights/thresholds.ts';
import type { PermissionLevel, PropertyType } from '../_shared/seo/property-match.ts';

export type Role = 'owner' | 'admin' | 'editor' | 'viewer';

export type ProjectRecord = {
  id: string;
  organizationId: string;
  normalizedUrl: string;
  verificationStatus: string;
  archived: boolean;
};

export type ConnectionRecord = {
  id: string;
  status: 'authorized' | 'active' | 'reauth_required' | 'disconnected';
  propertyUrl: string | null;
  /** The scope Google granted (space-separated); checked before URL inspection. */
  scope: string | null;
  ciphertext: string | null;
  nonce: string | null;
  keyVersion: number | null;
};

export type SelectedProperty = { url: string; type: PropertyType; permissionLevel: PermissionLevel };

export type StateRecord = {
  projectId: string;
  organizationId: string;
  userId: string;
  stateHash: Uint8Array;
  codeVerifier: string;
  redirectUri: string;
  expiresAt: string;
};

export type ConsumedState =
  | { status: 'unknown' | 'expired' | 'other_user' }
  | { status: 'ok'; projectId: string; organizationId: string; codeVerifier: string; redirectUri: string };

export type DbResult<T> = { ok: true; value: T } | { ok: false; code?: string | null };

export type SearchConsoleDeps = {
  authenticate: (request: Request) => Promise<{ ok: true; subject: string } | { ok: false; misconfigured: boolean }>;
  config: () => GoogleConfig | null;
  eventsConfigured: () => boolean;
  importKey: (config: GoogleConfig) => Promise<CryptoKey>;
  now: () => number;

  loadProject: (projectId: string) => Promise<DbResult<ProjectRecord | null>>;
  loadRole: (organizationId: string, subject: string) => Promise<DbResult<Role | null>>;
  loadConnection: (projectId: string) => Promise<DbResult<ConnectionRecord | null>>;
  saveState: (state: StateRecord) => Promise<DbResult<null>>;
  consumeState: (stateHash: Uint8Array, subject: string) => Promise<DbResult<ConsumedState>>;
  /** Stores a new authorization (status authorized, property cleared); the token is already encrypted. */
  saveAuthorization: (input: { connectionId: string; projectId: string; organizationId: string; subject: string; scope: string;
    ciphertext: Uint8Array; nonce: Uint8Array; keyVersion: number }) => Promise<DbResult<null>>;
  /** Selects the property (status active). When it differs from the previous one, earlier observations are deleted. */
  selectProperty: (projectId: string, property: SelectedProperty) => Promise<DbResult<{ changed: boolean }>>;
  requireReauthorization: (projectId: string, code: string) => Promise<void>;
  createSyncRun: (projectId: string, subject: string, trigger: 'initial' | 'manual') =>
    Promise<DbResult<{ runId: string; created: boolean }>>;
  dispatchSync: (runId: string, projectId: string) => Promise<void>;
  failSyncRun: (runId: string, code: string, message: string) => Promise<void>;
  disconnect: (projectId: string, deleteData: boolean) => Promise<DbResult<{ status: string; rowsDeleted: number }>>;
  lastInsightsAt: (projectId: string) => Promise<string | null>;
  refreshInsights: (projectId: string) => Promise<unknown>;
  /** The raw URL of a page key (audited page or Search Console page) of this project; service-side only. */
  resolvePageUrl: (projectId: string, pageKey: string) => Promise<DbResult<string | null>>;
  /** Serves a fresh cached result (reserved false) or counts one request against the quota (IQ001 when exhausted). */
  reserveInspection: (projectId: string, pageKey: string, force: boolean) =>
    Promise<DbResult<{ reserved: boolean; inspectedAt: string | null }>>;
  storeInspection: (projectId: string, pageKey: string, subject: string, result: InspectionResult) => Promise<DbResult<null>>;
  inspectionFailed: (projectId: string, pageKey: string, code: string) => Promise<void>;
  saveSettings: (projectId: string, thresholds: ThresholdOverrides, subject: string) => Promise<DbResult<null>>;

  exchangeCode: (config: GoogleConfig, code: string, verifier: string, redirectUri: string) => Promise<TokenResponse>;
  refreshAccessToken: (config: GoogleConfig, refreshToken: string) => Promise<string>;
  revokeToken: (config: GoogleConfig, token: string) => Promise<boolean>;
  listSites: (config: GoogleConfig, accessToken: string) => Promise<{ siteUrl: string; permissionLevel: string }[]>;
  inspectUrl: (config: GoogleConfig, accessToken: string, siteUrl: string, pageUrl: string) => Promise<InspectionResult>;

  log?: (event: string, details: Record<string, string | number | boolean>) => void;
};
