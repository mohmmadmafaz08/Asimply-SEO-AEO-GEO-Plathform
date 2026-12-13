import type { WpTransport } from '../_shared/wordpress/client.ts';
import type { ProjectRecord, Role, WpStore } from '../_shared/wordpress/records.ts';
import type { PageFetcher } from '../_shared/wordpress/verify.ts';

export type AuthResult = { ok: true; subject: string } | { ok: false; misconfigured: boolean };

export type WordpressConfig = {
  /** INTEGRATION_ENCRYPTION_KEY is set (its validity is checked on import). */
  encryptionKey: string | undefined;
  /** Inngest can receive events (apply, rollback and verification run in the worker). */
  eventsConfigured: boolean;
  /** WORDPRESS_LOCAL_TEST=local on a local Supabase stack: plain HTTP and private Docker addresses are allowed. */
  localTest: boolean;
};

export type WordpressDeps = {
  authenticate: (request: Request) => Promise<AuthResult>;
  store: WpStore;
  config: () => WordpressConfig;
  importKey: (raw: string | undefined) => Promise<CryptoKey>;
  transport: (siteUrl: string, localTest: boolean) => WpTransport;
  fetchPage: (siteUrl: string, localTest: boolean) => PageFetcher;
  sendEvent: (event: { name: string; data: Record<string, unknown> }) => Promise<void>;
  newId: () => string;
  now: () => number;
  log: (event: string, details: Record<string, string | number | boolean>) => void;
};

export type Context = { deps: WordpressDeps; subject: string; project: ProjectRecord; role: Role };

export const isApprover = (role: Role) => role === 'owner' || role === 'admin';
export const isEditor = (role: Role) => isApprover(role) || role === 'editor';
