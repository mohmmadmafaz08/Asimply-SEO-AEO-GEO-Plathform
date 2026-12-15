import type { SeoTask } from '@/src/lib/api/aiSchemas';
import type { TaskTarget } from '@/src/lib/api/aiApi';

// Mirrors ai_internal.task_transition_allowed (the server is the authority; these only decide which buttons to show).

export type StatusView = { label: string; detail: string; tone: 'neutral' | 'active' | 'done' | 'verified' | 'closed' };

export function statusView(task: Pick<SeoTask, 'status' | 'completion_source'>): StatusView {
  switch (task.status) {
    case 'suggested': return { label: 'Suggested', detail: 'Not started.', tone: 'neutral' };
    case 'in_progress': return { label: 'In progress', detail: 'Someone is working on it.', tone: 'active' };
    case 'applied':
      return task.completion_source === 'integration'
        ? { label: 'Applied by an integration', detail: 'Applied automatically; not yet confirmed on the live page.', tone: 'done' }
        : { label: 'Done · not verified', detail: 'Marked done by a team member. Asimply has not re-checked the live page.', tone: 'done' };
    case 'verified': return { label: 'Verified', detail: 'Applied by an integration and confirmed by re-checking the live page.', tone: 'verified' };
    case 'rejected': return { label: 'Rejected', detail: 'Will not be done. It can be restored.', tone: 'closed' };
    case 'awaiting_approval': return { label: 'Awaiting approval', detail: 'Waiting for an approver.', tone: 'neutral' };
    case 'approved': return { label: 'Approved', detail: 'Approved, not applied yet.', tone: 'active' };
    case 'failed': return { label: 'Failed', detail: 'The change could not be applied.', tone: 'closed' };
    case 'rolled_back': return { label: 'Rolled back', detail: 'The change was undone.', tone: 'closed' };
  }
}

export type TaskAction = { to: TaskTarget; label: string };

export function taskActions(task: Pick<SeoTask, 'status' | 'completion_source'>): TaskAction[] {
  switch (task.status) {
    case 'suggested': return [{ to: 'in_progress', label: 'Start' }, { to: 'applied', label: 'Mark done' }, { to: 'rejected', label: 'Reject' }];
    case 'in_progress': return [{ to: 'applied', label: 'Mark done' }, { to: 'suggested', label: 'Move back' }, { to: 'rejected', label: 'Reject' }];
    case 'applied': return task.completion_source === 'manual' ? [{ to: 'in_progress', label: 'Reopen' }] : [];
    case 'rejected': return [{ to: 'suggested', label: 'Restore' }];
    default: return [];
  }
}

export const HORIZON_LABELS = { now: 'Now', week: 'This week', month: 'This month' } as const;
export const SOURCE_LABELS: Record<SeoTask['source'], string> = { ai_plan: 'AI plan', recommendation: 'Opportunity', suggestion: 'Saved suggestion',
  manual: 'Added manually', audit_finding: 'Website Audit finding', performance_event: 'Monitoring alert', algorithm_update: 'Algorithm update recovery',
  competitor: 'Competitor opportunity' };

export type TaskFilter = 'open' | 'done' | 'rejected';
/** Executable tasks are grouped by execution.state (the server's view); a failed or conflicting change still needs attention. */
export function taskGroup(task: Pick<SeoTask, 'status' | 'execution'>): TaskFilter {
  const state = task.execution?.state;
  if (state) return state === 'applied_not_verified' || state === 'verified' ? 'done' : state === 'rejected' || state === 'rolled_back' ? 'rejected' : 'open';
  if (task.status === 'applied' || task.status === 'verified') return 'done';
  if (task.status === 'rejected' || task.status === 'failed' || task.status === 'rolled_back') return 'rejected';
  return 'open';
}
