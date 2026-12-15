import { serve } from 'npm:inngest@4.27.0/edge';
import { inngest } from '../_shared/inngest.ts';
import { analysisReconciler, analysisRun } from './functions.ts';
import { competitorAnalysis, competitorSchedule } from './competitor-functions.ts';
import { gscSchedule, gscSync, searchUpdatesSync } from './seo-functions.ts';
import { wpVerify, wpWrite } from './wp-functions.ts';

// Inngest calls this endpoint. The gateway JWT check is off (config.toml) because
// Inngest cannot send a Supabase JWT; instead serve() verifies the request signature
// with INNGEST_SIGNING_KEY and rejects unsigned or replayed requests.
// servePath must match because Supabase Edge Functions rewrite the request path.
Deno.serve(serve({
  client: inngest,
  functions: [analysisRun, analysisReconciler, gscSync, gscSchedule, searchUpdatesSync, wpWrite, wpVerify, competitorAnalysis, competitorSchedule],
  servePath: '/functions/v1/inngest',
}));
