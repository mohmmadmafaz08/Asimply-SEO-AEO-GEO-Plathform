import { z } from 'zod';
import { taskSchema, taskWarningSchema, wpObjectSchema } from './aiSchemas';

// Responses of the wordpress Edge Function (docs/architecture/m6-wordpress-action-engine.md §11.3). Credentials are
// never part of a response. Check ids and messages are shown verbatim, so an unknown check id is kept, not dropped.

const orNull = <T extends z.ZodTypeAny>(schema: T) => schema.nullable().default(null);
const okFlag = { success: z.literal(true).optional() };

export const WP_CHECK_IDS = ['https', 'domain', 'reachable', 'auth', 'connector', 'connector_version', 'capability', 'seo_plugin'] as const;
export const wpCheckSchema = z.object({ id: z.string().min(1).max(40), ok: z.boolean(), message: z.string().max(1000) });
export type WpCheck = z.infer<typeof wpCheckSchema>;
const checks = z.array(wpCheckSchema).max(20);

export const wpConnectionSchema = z.object({
  status: z.enum(['active', 'reauth_required', 'disconnected']),
  site_url: z.string().max(2048),
  connector_version: orNull(z.string().max(40)),
  wp_version: orNull(z.string().max(40)),
  seo_plugin: orNull(z.enum(['yoast', 'rank_math', 'none'])),
  seo_plugin_version: orNull(z.string().max(40)),
  seo_plugin_supported: orNull(z.boolean()),
  checks: checks.default([]),
  last_checked_at: orNull(z.string()),
  connected_at: orNull(z.string()),
  last_error_code: orNull(z.string().max(80)),
});
export type WpConnection = z.infer<typeof wpConnectionSchema>;

const count = z.number().int().min(0);
export const wpLimitsSchema = z.object({ writes_per_day: count, writes_used: count, rollbacks_per_day: count, rollbacks_used: count });
export type WpLimits = z.infer<typeof wpLimitsSchema>;

export const wpStatusSchema = z.object({
  ...okFlag,
  configured: z.boolean(),
  not_configured_reason: orNull(z.string().max(1000)),
  connection: orNull(wpConnectionSchema),
  limits: orNull(wpLimitsSchema),
});
export type WpStatus = z.infer<typeof wpStatusSchema>;

/** connect and test: nothing is stored unless every check passed. */
export const wpConnectResultSchema = z.object({ ...okFlag, connected: z.boolean(), connection: orNull(wpConnectionSchema), checks });
export type WpConnectResult = z.infer<typeof wpConnectResultSchema>;

export const wpDisconnectSchema = z.object({ ...okFlag, disconnected: z.literal(true), revoke_instructions: z.string().max(2000) });

export const wpPreviewSchema = z.object({
  ...okFlag,
  current: z.object({ value: z.string().max(4000).nullable(), hash: z.string().max(128), read_at: z.string() }).nullable(),
  proposed: orNull(z.string().max(4000)),
  warnings: z.array(taskWarningSchema).max(20).default([]),
  wp_object: orNull(wpObjectSchema),
  unsupported_reason: orNull(z.string().max(1000)),
});
export type WpPreview = z.infer<typeof wpPreviewSchema>;

export const wpTaskResultSchema = z.object({ ...okFlag, task: taskSchema });
export const wpProposeResultSchema = z.object({ ...okFlag, task: taskSchema, warnings: z.array(taskWarningSchema).max(20).default([]) });
