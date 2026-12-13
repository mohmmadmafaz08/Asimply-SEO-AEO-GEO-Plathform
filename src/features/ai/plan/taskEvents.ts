import type { SeoTask, TaskEvent } from '@/src/lib/api/aiSchemas';
import { statusView } from './taskStatus';

// The activity history of a task (seo_task_events). Details are masked by the server; they are shown as text, capped.

const EVENT_LABELS: Record<string, string> = {
  created: 'Created',
  edited: 'Edited',
  proposed: 'Value proposed',
  approved: 'Approved',
  rejected: 'Rejected',
  apply_attempt: 'Apply started',
  applied: 'Applied in WordPress',
  uncertain: 'Outcome uncertain, being reconciled',
  verify_attempt: 'Live page checked',
  verified: 'Verified on the live page',
  verify_failed: 'Live page does not show the change yet',
  rollback_attempt: 'Rollback started',
  rolled_back: 'Rolled back',
  conflict: 'Conflict: changed on the website',
  error: 'Error',
};

const status = (value: string | null) => statusView({ status: (value ?? 'suggested') as SeoTask['status'], completion_source: null }).label;

export function eventLabel(event: Pick<TaskEvent, 'event' | 'from_status' | 'to_status' | 'completion_source'>): string {
  const known = EVENT_LABELS[event.event];
  if (known) return known;
  if (event.event === 'status') {
    const to = statusView({ status: (event.to_status ?? 'suggested') as SeoTask['status'],
      completion_source: event.completion_source as SeoTask['completion_source'] }).label;
    return `${status(event.from_status)} → ${to}`;
  }
  return event.event.replace(/_/g, ' ');
}

/** Who acted: the worker, the signed-in user, or another member (member ids are not shown). */
export function actorLabel(actor: string, currentUserId: string | null): string {
  if (actor === 'asimply') return 'Asimply';
  return currentUserId !== null && actor === currentUserId ? 'You' : 'A team member';
}

const DETAIL_LABELS: Record<string, string> = {
  http_status: 'HTTP status',
  code: 'Code',
  error_code: 'Code',
  failure_code: 'Code',
  message: 'Message',
  revision: 'Revision',
  field: 'Field',
  observed_value: 'Observed on the live page',
  observed_hash: 'Observed hash',
  before_hash: 'Hash before',
  applied_hash: 'Hash applied',
  expected_hash: 'Expected hash',
  current_hash: 'Hash on the site',
  attempt: 'Attempt',
  outcome: 'Outcome',
  wp_object: 'WordPress object',
};
const MAX_DETAIL_TEXT = 500;

/** Label and text of each detail, in the server's order; nested values become capped JSON. */
export function eventDetails(details: Record<string, unknown> | null): { key: string; label: string; value: string }[] {
  if (!details) return [];
  return Object.entries(details).slice(0, 20).map(([key, raw]) => {
    const text = raw === null ? 'Not reported' : typeof raw === 'object' ? JSON.stringify(raw) : String(raw);
    return { key, label: DETAIL_LABELS[key] ?? key.replace(/_/g, ' '), value: text.length > MAX_DETAIL_TEXT ? `${text.slice(0, MAX_DETAIL_TEXT)}… (shortened)` : text };
  });
}
