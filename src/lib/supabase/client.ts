import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';

const browserEnvSchema = z.object({
  VITE_SUPABASE_URL: z.string().url(),
  VITE_SUPABASE_PUBLISHABLE_KEY: z.string().min(1),
});

let supabaseClient: SupabaseClient | undefined;
let clerkAccessToken: (() => Promise<string | null>) | undefined;

export function setClerkAccessTokenProvider(
  provider: (() => Promise<string | null>) | undefined
): void {
  clerkAccessToken = provider;
}

export function getSupabaseClient(): SupabaseClient {
  if (supabaseClient) return supabaseClient;

  const parsedEnv = browserEnvSchema.safeParse(import.meta.env);
  if (!parsedEnv.success) {
    const invalidVariables = parsedEnv.error.issues
      .map((issue) => issue.path.join('.'))
      .join(', ');
    throw new Error(
      `Supabase browser configuration is missing or invalid: ${invalidVariables}. Set these values in .env.local.`
    );
  }

  supabaseClient = createClient(
    parsedEnv.data.VITE_SUPABASE_URL,
    parsedEnv.data.VITE_SUPABASE_PUBLISHABLE_KEY,
    {
      accessToken: async () => (clerkAccessToken ? clerkAccessToken() : null),
    }
  );
  return supabaseClient;
}
