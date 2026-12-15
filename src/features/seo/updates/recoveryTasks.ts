import type { ActionType, SeoTask } from '@/src/lib/api/aiSchemas';
import type { RecoveryDecision, RecoveryItem } from '@/src/lib/api/updatesSchemas';

// How Action Plan tasks relate to an update's recovery plan. Task status describes the work, never its effect.

export type TimelineEntry = { at: string; text: string; href?: string };

const CLOSED = new Set(['verified', 'rejected', 'rolled_back']);

/**
 * The title and meta description actions of an item that still have no task: an item can offer both. An open task for the
 * same page and field from anywhere else counts too, because the server returns that one instead of creating another.
 */
export function remainingActionTypes(item: Pick<RecoveryItem, 'key' | 'action_types' | 'page_key'>, updateId: string,
  tasks: Pick<SeoTask, 'source_ref' | 'action_type' | 'page_key_hex' | 'status'>[]): ActionType[] {
  return item.action_types.filter((type) => !tasks.some((task) => (task.source_ref === `${updateId}:${item.key}:${type}` && task.status !== 'rejected')
    || (item.page_key !== null && task.page_key_hex === item.page_key && task.action_type === type && !CLOSED.has(task.status))));
}

/** "3 recommendations open · 1 dismissed · 2 tasks: 1 to do, 0 done but not verified, 1 verified on the live page". */
export function planCounts(items: Pick<RecoveryItem, 'key'>[], decisions: Pick<RecoveryDecision, 'key' | 'status'>[], tasks: Pick<SeoTask, 'status'>[]): string {
  const status = new Map(decisions.map((row) => [row.key, row.status]));
  const open = items.filter((item) => (status.get(item.key) ?? 'open') === 'open').length;
  const dismissed = items.filter((item) => status.get(item.key) === 'dismissed').length;
  const count = (...states: SeoTask['status'][]) => tasks.filter((task) => states.includes(task.status)).length;
  const plan = `${open} recommendation${open === 1 ? '' : 's'} open · ${dismissed} dismissed`;
  if (tasks.length === 0) return plan;
  const closed = count('rejected', 'rolled_back');
  const failed = count('failed');
  return `${plan} · ${tasks.length} task${tasks.length === 1 ? '' : 's'}: ${count('suggested', 'awaiting_approval', 'approved', 'in_progress')} to do, ${count('applied')} done but not verified, ${count('verified')} verified on the live page${failed ? `, ${failed} failed` : ''}${closed ? `, ${closed} rejected or rolled back` : ''}`;
}

/**
 * What happened to tasks since the baseline began: this update's own tasks (added, done), and every change Asimply
 * applied to the website, whatever the task came from.
 */
export function taskEntries(tasks: SeoTask[], updateId: string, since: string): TimelineEntry[] {
  return tasks.flatMap((task): TimelineEntry[] => {
    const own = task.source === 'algorithm_update' && Boolean(task.source_ref?.startsWith(`${updateId}:`));
    const out: TimelineEntry[] = own ? [{ at: task.created_at, text: `Task added: ${task.title}` }] : [];
    if (task.completion_source === 'manual' && own && task.status === 'applied') {
      out.push({ at: task.status_changed_at, text: `Task marked done by the team (not verified): ${task.title}` });
    }
    const applied = task.execution?.applied_at ?? null;
    const verified = task.execution?.verified_at ?? null;
    if (applied) out.push({ at: applied, text: `Website change applied: ${task.title}` });
    if (verified) out.push({ at: verified, text: `Website change verified on the live page: ${task.title}` });
    else if (task.status === 'verified') out.push({ at: task.status_changed_at, text: `Website change verified on the live page: ${task.title}` });
    if (task.status === 'rolled_back') out.push({ at: task.status_changed_at, text: `Website change rolled back: ${task.title}` });
    return out;
  }).filter((entry) => entry.at.slice(0, 10) >= since);
}