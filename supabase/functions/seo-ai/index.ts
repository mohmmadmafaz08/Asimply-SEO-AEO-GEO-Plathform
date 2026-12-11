import { aiAvailability } from '../_shared/ai/config.ts';
import { createGeminiProvider } from '../_shared/ai/gemini.ts';
import { ClerkConfigurationError, verifyClerkRequest } from '../_shared/clerk.ts';
import { getServiceSupabase } from '../_shared/supabase.ts';
import { handleSeoAi } from './handler.ts';
import { createSeoAiStore } from './store.ts';
import type { SeoAiDeps } from './types.ts';

function deps(): SeoAiDeps {
  return {
    authenticate: async (request) => {
      try {
        return { ok: true, subject: (await verifyClerkRequest(request)).subject };
      } catch (error) {
        return { ok: false, misconfigured: error instanceof ClerkConfigurationError };
      }
    },
    availability: () => aiAvailability((name) => Deno.env.get(name)),
    provider: (config) => createGeminiProvider(config, (input, init) => fetch(input, init)),
    store: createSeoAiStore(getServiceSupabase()),
    log: (event, details) => console.log(JSON.stringify({ function: 'seo-ai', event, ...details })),
  };
}

Deno.serve((request) => handleSeoAi(request, deps()));
