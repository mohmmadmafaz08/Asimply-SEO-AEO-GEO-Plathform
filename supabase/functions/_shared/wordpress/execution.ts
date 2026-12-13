// The execution view of an executable task (M6 §11.2). state is computed here, on the server, and is the only value
// the UI uses to label the task. A task a person marked done by hand has no execution view: it is shown as a manual
// completion, never as a change Asimply applied.
import { z } from 'zod';

export const EXECUTION_COLUMNS = 'task_id,field,wp_object_type,wp_object_id,revision,before_value,before_hash,proposed_value,warnings,'
  + 'approved_revision,approved_by,approved_role,approved_at,operation,operation_key,operation_state,applied_hash,applied_at,verified_at,'
  + 'last_check_at,next_check_at,verify_attempts,last_observed_value,failure_code,failure_message,rolled_back_at,proposal_connection_id';

const text = z.string().nullable();
export const executionRowSchema = z.object({
  task_id: z.string().uuid(), field: z.enum(['title', 'description']), wp_object_type: z.enum(['post', 'page']).nullable(),
  wp_object_id: z.union([z.number(), z.string()]).nullable(), revision: z.number().int(), before_value: text, before_hash: text, proposed_value: text,
  warnings: z.array(z.object({ code: z.string(), message: z.string() })).catch([]), approved_revision: z.number().int().nullable(),
  approved_by: text, approved_role: z.enum(['owner', 'admin']).nullable(), approved_at: text, operation: z.enum(['apply', 'rollback']).nullable(),
  operation_key: text, operation_state: z.enum(['queued', 'sent', 'uncertain']).nullable(), applied_hash: text, applied_at: text,
  verified_at: text, last_check_at: text, next_check_at: text, verify_attempts: z.number().int(), last_observed_value: text,
  failure_code: text, failure_message: text, rolled_back_at: text, proposal_connection_id: z.string().uuid().nullable(),
});
export type ExecutionRow = z.infer<typeof executionRowSchema>;

export type ExecutionState = 'needs_value' | 'awaiting_approval' | 'approved' | 'applying' | 'rolling_back' | 'uncertain'
  | 'applied_not_verified' | 'verified' | 'conflict' | 'failed' | 'rolled_back' | 'rejected';

type TaskStatus = { status: string; completion_source: string | null };

export function executionState(task: TaskStatus, row: ExecutionRow): ExecutionState {
  switch (task.status) {
    case 'rejected': return 'rejected';
    case 'rolled_back': return 'rolled_back';
    case 'verified': return 'verified';
    case 'applied': return 'applied_not_verified';
    case 'approved': return 'approved';
    case 'awaiting_approval': return 'awaiting_approval';
    case 'failed': return row.failure_code === 'WP_CONFLICT' ? 'conflict' : 'failed';
    case 'in_progress':
      if (row.operation_state === 'uncertain') return 'uncertain';
      return row.operation === 'rollback' ? 'rolling_back' : 'applying';
    default: return 'needs_value';
  }
}

const objectId = (value: string | number | null) => (value === null ? null : Number(value));

/** viewer: the signed-in user, so their own approval reads "you". */
export function executionView(task: TaskStatus, row: ExecutionRow | null, viewer: string | null) {
  if (!row || (task.completion_source === 'manual' && (task.status === 'applied' || task.status === 'verified'))) return null;
  const id = objectId(row.wp_object_id);
  const approvedBy = row.approved_by === null ? null : row.approved_by === viewer ? 'you' : row.approved_role === 'owner' ? 'an owner' : 'an admin';
  const canRollback = (task.status === 'applied' || task.status === 'verified') && task.completion_source === 'integration'
    && row.applied_hash !== null && row.before_value !== null && row.operation === null;
  return {
    state: executionState(task, row), revision: row.revision, field: row.field,
    wp_object: row.wp_object_type && id ? { type: row.wp_object_type, id } : null,
    before_value: row.before_value, proposed_value: row.proposed_value, approved_revision: row.approved_revision, approved_by: approvedBy,
    approved_at: row.approved_at, applied_at: row.applied_at, verified_at: row.verified_at, last_check_at: row.last_check_at,
    next_check_at: row.next_check_at, verify_attempts: row.verify_attempts, last_observed_value: row.last_observed_value,
    failure_code: row.failure_code, failure_message: row.failure_message, warnings: row.warnings, can_rollback: canRollback,
  };
}
export type ExecutionView = NonNullable<ReturnType<typeof executionView>>;
