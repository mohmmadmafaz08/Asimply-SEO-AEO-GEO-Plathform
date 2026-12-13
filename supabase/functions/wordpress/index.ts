import { ClerkConfigurationError, verifyClerkRequest } from '../_shared/clerk.ts';
import { inngest, inngestEventKeyConfigured } from '../_shared/inngest.ts';
import { importTokenKey } from '../_shared/seo/token-crypto.ts';
import { getServiceSupabase } from '../_shared/supabase.ts';
import { createWpStore } from '../_shared/wordpress/store.ts';
import { createPageFetcher, createWpTransport, wpLocalTestEnabled } from '../_shared/wordpress/transport.ts';
import { handleWordpress } from './handler.ts';
import type { WordpressDeps } from './types.ts';

const env = (name: string) => Deno.env.get(name);

function deps(): WordpressDeps {
  return {
    authenticate: async (request) => {
      try {
        return { ok: true, subject: (await verifyClerkRequest(request)).subject };
      } catch (error) {
        return { ok: false, misconfigured: error instanceof ClerkConfigurationError };
      }
    },
    store: createWpStore(getServiceSupabase()),
    config: () => ({ encryptionKey: env('INTEGRATION_ENCRYPTION_KEY'), eventsConfigured: inngestEventKeyConfigured(), localTest: wpLocalTestEnabled(env) }),
    importKey: (raw) => importTokenKey(raw),
    transport: (siteUrl, localTest) => createWpTransport(siteUrl, localTest),
    fetchPage: (siteUrl, localTest) => createPageFetcher(siteUrl, localTest),
    sendEvent: async (event) => {
      await inngest.send(event);
    },
    newId: () => crypto.randomUUID(),
    now: () => Date.now(),
    // Structured, credential-free operational events only.
    log: (event, details) => console.log(JSON.stringify({ function: 'wordpress', event, ...details })),
  };
}

Deno.serve((request) => handleWordpress(request, deps()));
