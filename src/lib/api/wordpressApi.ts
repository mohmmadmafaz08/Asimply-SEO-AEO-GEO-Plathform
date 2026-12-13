import { z } from 'zod';
import type { ApiResult } from '@/src/lib/types';
import { getSupabaseClient } from '@/src/lib/supabase/client';
import { apiErr, ok } from './client';
import {
  type WpConnectResult, wpConnectResultSchema, wpDisconnectSchema, type WpPreview, wpPreviewSchema, wpProposeResultSchema, type WpStatus,
  wpStatusSchema, wpTaskResultSchema,
} from './wordpressSchemas';
import { uuidSchema } from './workspaceDataSchema';

// WordPress connection and executable task actions (wordpress Edge Function, Clerk-authenticated). The server checks
// membership and role, binds approvals to the exact value and revision, and enforces the daily limits; the UI only
// hides controls. The Application Password is sent once, over this request, and never kept or logged in the browser.

const errorSchema = z.object({ success: z.literal(false), error: z.object({ code: z.string(), message: z.string() }) });

async function invoke<T>(body: Record<string, unknown>, schema: z.ZodType<T>, fallback: string): Promise<ApiResult<T>> {
  if (!uuidSchema.safeParse(body.projectId).success) return apiErr('INVALID_PROJECT_ID', 'The project ID is invalid.', false);
  if ('taskId' in body && !uuidSchema.safeParse(body.taskId).success) return apiErr('INVALID_TASK_ID', 'The task ID is invalid.', false);
  try {
    const { data, error } = await getSupabaseClient().functions.invoke('wordpress', { body });
    if (error) {
      const context = (error as { context?: unknown }).context;
      if (context instanceof Response) {
        const parsed = errorSchema.safeParse(await context.clone().json().catch(() => null));
        if (parsed.success) return apiErr(parsed.data.error.code, parsed.data.error.message, context.status >= 500 || context.status === 429);
      }
      return apiErr('WP_REQUEST_FAILED', fallback);
    }
    const parsed = schema.safeParse(data);
    return parsed.success ? ok(parsed.data) : apiErr('INVALID_WP_RESPONSE', 'The WordPress service returned an invalid response.', false);
  } catch {
    return apiErr('WP_REQUEST_FAILED', fallback);
  }
}

export function getWordpressStatus(projectId: string): Promise<ApiResult<WpStatus>> {
  return invoke({ action: 'status', projectId }, wpStatusSchema, 'Could not load the WordPress connection.');
}

/** WordPress usernames are at most 60 characters; Application Passwords are 24 characters, often shown in groups of four. */
export function connectWordpress(projectId: string, username: string, applicationPassword: string): Promise<ApiResult<WpConnectResult>> {
  const user = username.trim();
  const password = applicationPassword.trim();
  if (user.length < 1 || user.length > 60 || password.length < 1 || password.length > 200) {
    return Promise.resolve(apiErr('INVALID_CREDENTIALS', 'Enter the WordPress username and the Application Password.', false));
  }
  return invoke({ action: 'connect', projectId, username: user, applicationPassword: password }, wpConnectResultSchema, 'Could not connect WordPress.');
}

export function testWordpress(projectId: string): Promise<ApiResult<WpConnectResult>> {
  return invoke({ action: 'test', projectId }, wpConnectResultSchema, 'Could not test the WordPress connection.');
}

export function disconnectWordpress(projectId: string): Promise<ApiResult<z.infer<typeof wpDisconnectSchema>>> {
  return invoke({ action: 'disconnect', projectId }, wpDisconnectSchema, 'Could not disconnect WordPress.');
}

export function getTaskPreview(projectId: string, taskId: string): Promise<ApiResult<WpPreview>> {
  return invoke({ action: 'task_preview', projectId, taskId }, wpPreviewSchema, 'Could not read the current value from WordPress.');
}

export function proposeTaskValue(projectId: string, taskId: string, proposed: string) {
  const value = proposed.trim().normalize('NFC');
  if (value.length < 1 || value.length > 1000) {
    return Promise.resolve(apiErr<z.infer<typeof wpProposeResultSchema>>('INVALID_VALUE', 'Enter a value of 1 to 1,000 characters.', false));
  }
  return invoke({ action: 'task_propose', projectId, taskId, proposed: value }, wpProposeResultSchema, 'Could not save the proposed value.');
}

export type TaskCommand = 'approve' | 'reject' | 'apply' | 'rollback' | 'verify';

const COMMAND_FAILURE: Record<TaskCommand, string> = {
  approve: 'Could not approve the task.',
  reject: 'Could not reject the task.',
  apply: 'Could not start applying the change.',
  rollback: 'Could not start the rollback.',
  verify: 'Could not check the live page.',
};

/** approve and apply carry the revision the user saw, so the server refuses them if the value changed meanwhile. */
export function runTaskCommand(projectId: string, taskId: string, command: TaskCommand, revision?: number) {
  const needsRevision = command === 'approve' || command === 'apply';
  if (needsRevision && (revision === undefined || !Number.isInteger(revision) || revision < 0)) {
    return Promise.resolve(apiErr<z.infer<typeof wpTaskResultSchema>>('INVALID_REVISION', 'The task revision is invalid.', false));
  }
  return invoke({ action: `task_${command}`, projectId, taskId, ...(needsRevision ? { revision } : {}) }, wpTaskResultSchema, COMMAND_FAILURE[command]);
}
