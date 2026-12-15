import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '@/src/components/ui/button';
import { Textarea } from '@/src/components/ui/textarea';
import { StatusText } from '@/src/components/shared/Dot';
import type { SeoTask } from '@/src/lib/api/aiSchemas';
import type { RecoveryDecision, RecoveryItem } from '@/src/lib/api/updatesSchemas';
import { errorMessage } from '@/src/features/audit/useAudit';
import { projectPath } from '@/src/features/workspace/sections';
import type { SeoView } from '../view';
import { PriorityPill } from '../components/primitives';
import { EFFORT_LABELS } from './format';
import { remainingActionTypes } from './recoveryTasks';
import { useCreateRecoveryTask, useSaveRecoveryDecision } from './useUpdates';

const DIGEST = /^[0-9a-f]{64}$/;
const ACTION_LABELS = { set_seo_title: 'Add as SEO title task', set_meta_description: 'Add as meta description task' } as const;

/** titles: the investigation and recovery items by key, so evidence and dependencies read as text. */
type Props = { view: SeoView; updateId: string; item: RecoveryItem; titles: Map<string, string>; tasks: SeoTask[]; decision: RecoveryDecision | undefined };

/** One deterministic recommendation and the team's decision on it. Nothing here changes the website. */
export function RecoveryItemCard({ view, updateId, item, titles, tasks, decision }: Props) {
  const save = useSaveRecoveryDecision(view.projectId);
  const task = useCreateRecoveryTask(view.projectId);
  const [editing, setEditing] = useState(false);
  const [action, setAction] = useState(decision?.action_override ?? item.action);
  const [note, setNote] = useState(decision?.note ?? '');
  const status = decision?.status ?? 'open';
  const shownAction = decision?.action_override ?? item.action;
  const error = save.error ?? task.error;
  const pageKey = item.page_key && DIGEST.test(item.page_key) ? item.page_key : null;
  const named = (keys: string[]) => keys.flatMap((key) => titles.get(key) ?? []);
  const evidence = named(item.evidence);
  const dependencies = named(item.dependencies);
  const actionTypes = remainingActionTypes(item, updateId, tasks);
  // Dismissing and restoring keep the saved edit and note: the server stores the whole decision each time.
  const kept = { actionText: decision?.action_override ?? undefined, note: decision?.note ?? undefined };
  const decide = (next: 'open' | 'dismissed', values: { actionText?: string; note?: string } = kept) =>
    save.mutate({ updateId, key: item.key, status: next, ...values }, { onSuccess: () => setEditing(false) });
  const startEditing = () => {
    setAction(shownAction);
    setNote(decision?.note ?? '');
    setEditing(true);
  };
  const taskButtons = item.action_types.length > 0 ? actionTypes.map((type) => (
    <Button key={type} size="sm" variant="outline" loading={task.isPending} onClick={() => task.mutate({ updateId, key: item.key, actionType: type })}>{ACTION_LABELS[type]}</Button>
  )) : status === 'task_created' ? null
    : <Button size="sm" variant="outline" loading={task.isPending} onClick={() => task.mutate({ updateId, key: item.key })}>Add to Action Plan</Button>;

  return (
    <li className={`space-y-2 rounded-lg border border-line px-4 py-3 text-sm ${status === 'dismissed' ? 'opacity-70' : ''}`}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <PriorityPill priority={item.priority} />
        <span className="text-xs text-muted">{EFFORT_LABELS[item.effort]}</span>
        {status === 'dismissed' && <StatusText tone="neutral">Dismissed</StatusText>}
        {status === 'task_created' && <StatusText tone="accent">In the Action Plan</StatusText>}
      </div>
      <p className="break-words font-medium text-primary">{item.title}</p>
      <p className="text-secondary">{item.problem}</p>
      {item.page && (pageKey ? <Link className="block break-all text-xs text-accent hover:underline" to={view.href('pages', { page: pageKey })}>{item.page}</Link>
        : <p className="break-all text-xs text-secondary">{item.page}</p>)}
      {editing ? (
        <div className="space-y-2">
          <label className="block space-y-1"><span className="text-xs text-secondary">Action</span>
            <Textarea value={action} onChange={(event) => setAction(event.target.value)} maxLength={2000} rows={3} /></label>
          <label className="block space-y-1"><span className="text-xs text-secondary">Note (optional)</span>
            <Textarea value={note} onChange={(event) => setNote(event.target.value)} maxLength={500} rows={2} /></label>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" loading={save.isPending} disabled={action.trim().length === 0}
              onClick={() => decide('open', { actionText: action.trim() === item.action ? undefined : action, note })}>Save</Button>
            <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>Cancel</Button>
          </div>
        </div>
      ) : (
        <p className="text-primary"><span className="text-secondary">Action: </span>{shownAction}{decision?.action_override ? <span className="text-xs text-muted"> (edited)</span> : ''}</p>
      )}
      {decision?.note && !editing && <p className="text-xs text-secondary">Note: {decision.note}</p>}
      <dl className="grid gap-x-4 gap-y-1 text-xs sm:grid-cols-[auto_1fr]">
        {evidence.length > 0 && <><dt className="text-muted">Evidence</dt><dd className="text-secondary">{evidence.join('; ')}</dd></>}
        <dt className="text-muted">Why this priority</dt><dd className="text-secondary">{item.priority_rationale}</dd>
        {dependencies.length > 0 && <><dt className="text-muted">Do first</dt><dd className="text-secondary">{dependencies.join('; ')}</dd></>}
        <dt className="text-muted">How to verify</dt><dd className="text-secondary">{item.verification}</dd>
        <dt className="text-muted">Limitations</dt><dd className="text-secondary">{item.limitations}</dd>
      </dl>
      {view.canEdit && !editing && (
        <div className="flex flex-wrap items-center gap-2 pt-1">
          {status === 'task_created' ? (
            <><Link className="text-sm font-medium text-accent hover:underline" to={projectPath(view.projectId, 'action-plan')}>Open the Action Plan</Link>{taskButtons}</>
          ) : status === 'dismissed' ? (
            <Button size="sm" variant="outline" loading={save.isPending} onClick={() => decide('open')}>Restore</Button>
          ) : (
            <>
              {taskButtons}
              <Button size="sm" variant="ghost" onClick={startEditing}>Edit</Button>
              <Button size="sm" variant="ghost" loading={save.isPending} onClick={() => decide('dismissed')}>Dismiss</Button>
            </>
          )}
          {item.action_types.length > 0 && status === 'open' && (
            <span className="text-xs text-muted">The text is written and approved in the Action Plan before anything is sent to WordPress.</span>
          )}
        </div>
      )}
      {error && <p role="alert" className="text-sm text-critical">{errorMessage(error, 'The change could not be saved.')}</p>}
    </li>
  );
}
