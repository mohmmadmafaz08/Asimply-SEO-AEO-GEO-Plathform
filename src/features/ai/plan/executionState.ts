import type { ActionType, ExecutionState, TaskExecution } from '@/src/lib/api/aiSchemas';
import type { OrganizationRole } from '@/src/lib/api/workspaceDataApi';

// Executable (WordPress) tasks, M6 §11.2. The label comes from execution.state only, computed on the server. The
// actions below only decide which controls to show: the server checks role, state, revision and approval again.

export const VERIFIED_MEANING = 'Verified means the live page now shows the change. It does not mean rankings, clicks or indexing changed.';
export const ILLUSTRATION_LABEL = 'Illustration, not how Google will show it';

export type ExecutionTone = 'neutral' | 'active' | 'done' | 'verified' | 'closed' | 'problem';
export type ExecutionView = { label: string; detail: string; tone: ExecutionTone };
/** Badge variant per tone, for manual statuses (taskStatus.ts) and execution states alike. */
export const TONE_BADGE = { neutral: 'neutral', active: 'accent', done: 'medium', verified: 'success', closed: 'neutral', problem: 'critical' } as const;

const VIEWS: Record<ExecutionState, ExecutionView> = {
  needs_value: { label: 'Needs a value', detail: 'Write the new value. An owner or admin then approves it before anything changes on the website.', tone: 'neutral' },
  awaiting_approval: { label: 'Awaiting approval', detail: 'An owner or admin must approve this exact value before it can be applied.', tone: 'neutral' },
  approved: { label: 'Approved', detail: 'Approved, not applied yet. Nothing has changed on the website.', tone: 'active' },
  applying: { label: 'Applying', detail: 'Asimply is writing the approved value to WordPress.', tone: 'active' },
  rolling_back: { label: 'Rolling back', detail: 'Asimply is restoring the previous value in WordPress.', tone: 'active' },
  uncertain: {
    label: 'Outcome uncertain · being reconciled',
    detail: 'WordPress did not answer clearly. Asimply is reading the field again to find out whether the change was made; it is not marked failed.',
    tone: 'problem',
  },
  applied_not_verified: {
    label: 'Applied · not verified',
    detail: 'WordPress accepted the change. The live page has not shown it yet; page caches can delay this.',
    tone: 'done',
  },
  verified: { label: 'Verified', detail: VERIFIED_MEANING, tone: 'verified' },
  conflict: { label: 'Conflict', detail: 'The value on the website changed after this task was prepared. Nothing was overwritten.', tone: 'problem' },
  failed: { label: 'Failed', detail: 'The change could not be applied.', tone: 'problem' },
  rolled_back: { label: 'Rolled back', detail: 'The previous value was restored in WordPress.', tone: 'closed' },
  rejected: { label: 'Rejected', detail: 'Will not be applied.', tone: 'closed' },
};

export function executionView(execution: Pick<TaskExecution, 'state' | 'failure_message'>): ExecutionView {
  const view = VIEWS[execution.state];
  return execution.state === 'failed' && execution.failure_message ? { ...view, detail: execution.failure_message } : view;
}

export const ACTION_LABELS: Record<ActionType, string> = { set_seo_title: 'Set SEO title', set_meta_description: 'Set meta description' };
export const FIELD_LABELS: Record<TaskExecution['field'], string> = { title: 'SEO title', description: 'Meta description' };

/** States in which the server is working on the task; the list is re-read until they settle. */
export const BUSY_STATES: ReadonlySet<ExecutionState> = new Set(['applying', 'rolling_back', 'uncertain']);

export type ExecutionAction = 'propose' | 'approve' | 'reject' | 'apply' | 'verify' | 'rollback';

const isApprover = (role: OrganizationRole) => role === 'owner' || role === 'admin';
const isEditor = (role: OrganizationRole) => isApprover(role) || role === 'editor';

/**
 * The controls to show. connected: the project's WordPress connection is active and passes every check; proposing reads
 * the live value from WordPress, and applying and rolling back write to it, so they need it. Checking the public page
 * and rejecting do not.
 */
export function executionActions(execution: TaskExecution, role: OrganizationRole, connected: boolean): ExecutionAction[] {
  const editor = isEditor(role);
  const approver = isApprover(role);
  const approvedThis = execution.approved_revision !== null && execution.approved_revision === execution.revision;
  const actions: ExecutionAction[] = [];
  const add = (allowed: boolean, action: ExecutionAction) => { if (allowed) actions.push(action); };
  switch (execution.state) {
    case 'needs_value':
      add(editor && connected, 'propose');
      add(editor, 'reject');
      break;
    case 'awaiting_approval':
      add(approver && execution.proposed_value !== null, 'approve');
      add(editor && connected, 'propose');
      add(editor, 'reject');
      break;
    case 'approved':
      add(approver && connected && approvedThis, 'apply');
      add(editor && connected, 'propose');
      break;
    case 'failed':
      add(approver && connected && approvedThis && execution.failure_code !== 'WP_CONFLICT', 'apply');
      add(editor && connected, 'propose');
      add(editor, 'reject');
      break;
    case 'conflict':
      add(editor && connected, 'propose');
      add(editor, 'reject');
      break;
    case 'applied_not_verified':
      add(editor, 'verify');
      add(approver && connected && execution.can_rollback, 'rollback');
      break;
    case 'verified':
      add(approver && connected && execution.can_rollback, 'rollback');
      break;
    default:
      break;
  }
  return actions;
}

/** Why a member does not see a control, so read-only users are told instead of finding nothing. */
export function missingControlReason(execution: TaskExecution, role: OrganizationRole, connected: boolean): string | null {
  if (role === 'viewer') return 'Viewers can read tasks. An editor can propose values; an owner or admin approves and applies them.';
  if (!connected && !['rejected', 'rolled_back'].includes(execution.state)) {
    return 'WordPress is not connected, so Asimply cannot read or change this value. You can still change it yourself.';
  }
  if (!isApprover(role) && ['awaiting_approval', 'approved', 'verified', 'applied_not_verified'].includes(execution.state)) {
    return 'Only an owner or admin can approve, apply or roll back a change.';
  }
  return null;
}

// Values (M6 §11 "Values"). Length outside the guide is a warning that needs review, never a refusal.

export const VALUE_RULES = {
  title: { guide: [30, 60] as const, max: 300 },
  description: { guide: [120, 160] as const, max: 1000 },
};

/** Characters as people count them (code points of the NFC form), after trimming. */
export function countCharacters(value: string): number {
  return [...value.trim().normalize('NFC')].length;
}

export type ValueCount = { length: number; guide: readonly [number, number]; max: number; withinGuide: boolean; overMax: boolean; text: string };

export function valueCount(field: TaskExecution['field'], value: string): ValueCount {
  const { guide, max } = VALUE_RULES[field];
  const length = countCharacters(value);
  const withinGuide = length >= guide[0] && length <= guide[1];
  const overMax = length > max;
  const text = `${length} characters · guide ${guide[0]}–${guide[1]}`
    + (overMax ? ` · over the ${max}-character limit` : length > 0 && !withinGuide ? ' · outside the guide, review before approving' : '');
  return { length, guide, max, withinGuide, overMax, text };
}

/** The refusals the server applies, checked before sending so the user sees them at once. The server checks again. */
export function valueProblems(field: TaskExecution['field'], value: string, current: string | null): string[] {
  const trimmed = value.trim().normalize('NFC');
  if (trimmed.length === 0) return ['Enter a value.'];
  const problems: string[] = [];
  const { max } = VALUE_RULES[field];
  if (countCharacters(trimmed) > max) problems.push(`Use at most ${max} characters.`);
  if (/<\/?[a-z][^>]*>/i.test(trimmed)) problems.push('Remove the HTML tags: WordPress shows them as text.');
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) problems.push('Remove line breaks and other control characters.');
  if (/%%[^%\s]+%%|%[a-z_][a-z0-9_]*%/i.test(trimmed)) problems.push('Remove the template variables (such as %%title%%): write the final text.');
  if (current !== null && trimmed === current.trim().normalize('NFC')) problems.push('The value is the same as the current value.');
  return problems;
}
