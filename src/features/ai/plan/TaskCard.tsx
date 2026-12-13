import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Badge } from '@/src/components/ui/badge';
import { Button } from '@/src/components/ui/button';
import { Input } from '@/src/components/ui/input';
import { NativeSelect } from '@/src/components/ui/native-select';
import { Textarea } from '@/src/components/ui/textarea';
import type { SeoTask } from '@/src/lib/api/aiSchemas';
import type { TaskChanges } from '@/src/lib/api/aiApi';
import { formatDateTime } from '@/src/lib/utils';
import { errorMessage } from '@/src/features/audit/useAudit';
import { PriorityPill } from '@/src/features/seo/components/primitives';
import { seoPath } from '@/src/features/seo/seoParams';
import { Fact } from '../components/RecommendationCard';
import { useTaskEvents, useTransitionTask, useUpdateTask } from '../useAi';
import { ACTION_LABELS, executionView, TONE_BADGE } from './executionState';
import { eventLabel } from './taskEvents';
import { HORIZON_LABELS, SOURCE_LABELS, statusView, taskActions } from './taskStatus';

function History({ projectId, taskId }: { projectId: string; taskId: string }) {
  const events = useTaskEvents(projectId, taskId);
  if (events.isPending) return <p className="text-xs text-secondary">Loading history…</p>;
  if (events.isError) return <p className="text-xs text-critical">{errorMessage(events.error, 'Could not load the task history.')}</p>;
  return (
    <ol className="space-y-0.5 text-xs text-secondary">
      {events.data.map((event) => <li key={event.id}>{formatDateTime(event.created_at)}: {eventLabel(event)}</li>)}
    </ol>
  );
}

function EditForm({ task, onSave, onCancel, pending }: { task: SeoTask; onSave: (changes: TaskChanges) => void; onCancel: () => void; pending: boolean }) {
  const [title, setTitle] = useState(task.title);
  const [action, setAction] = useState(task.action);
  const [notes, setNotes] = useState(task.notes ?? '');
  const [horizon, setHorizon] = useState(task.horizon);
  const [priority, setPriority] = useState(task.priority);
  return (
    <form className="space-y-3 rounded-lg bg-subtle p-4" onSubmit={(event) => { event.preventDefault(); onSave({ title, action, notes, horizon, priority }); }}>
      <label className="block space-y-1 text-xs text-secondary">Title<Input value={title} maxLength={200} onChange={(event) => setTitle(event.target.value)} /></label>
      <label className="block space-y-1 text-xs text-secondary">What to do<Textarea value={action} maxLength={2000} onChange={(event) => setAction(event.target.value)} /></label>
      <label className="block space-y-1 text-xs text-secondary">Notes<Textarea value={notes} maxLength={2000} rows={2} onChange={(event) => setNotes(event.target.value)} /></label>
      <div className="flex flex-wrap gap-3 text-xs text-secondary">
        <label className="flex items-center gap-1.5">When<NativeSelect value={horizon} onChange={(event) => setHorizon(event.target.value as SeoTask['horizon'])}>
          <option value="now">Now</option><option value="week">This week</option><option value="month">This month</option></NativeSelect></label>
        <label className="flex items-center gap-1.5">Priority<NativeSelect value={priority} onChange={(event) => setPriority(event.target.value as SeoTask['priority'])}>
          <option value="high">High</option><option value="medium">Medium</option><option value="low">Low</option></NativeSelect></label>
      </div>
      <div className="flex gap-2"><Button size="sm" type="submit" disabled={pending || !title.trim() || !action.trim()}>Save</Button>
        <Button size="sm" variant="ghost" type="button" onClick={onCancel}>Cancel</Button></div>
    </form>
  );
}

/** What to do, the page, and the why/outcome/verify facts of a task. Also used by the task panel. */
export function TaskDetails({ projectId, task }: { projectId: string; task: SeoTask }) {
  const more = task.rationale || task.expected_outcome || task.verification_method || task.notes || task.dependencies.length > 0;
  return (
    <div className="space-y-2">
      <dl className="space-y-2">
        <Fact label="What to do">{task.action}</Fact>
        {task.page_display && (
          <Fact label="Page">
            <span className="break-all font-mono text-xs">
              {task.page_key_hex ? <Link className="text-accent hover:underline" to={seoPath(projectId, 'pages', undefined, { page: task.page_key_hex })}>{task.page_display}</Link> : task.page_display}
            </span>
          </Fact>
        )}
      </dl>
      {more && (
        <details>
          <summary className="w-fit text-xs font-medium text-accent hover:underline">Why, expected outcome and how to verify</summary>
          <dl className="mt-2 space-y-2">
            {task.rationale && <Fact label="Why">{task.rationale}</Fact>}
            {task.expected_outcome && <Fact label="Expected outcome">{task.expected_outcome}</Fact>}
            {task.verification_method && <Fact label="How to verify">{task.verification_method}</Fact>}
            {task.notes && <Fact label="Notes">{task.notes}</Fact>}
            {task.dependencies.length > 0 && <Fact label="After">{task.dependencies.join('; ')}</Fact>}
          </dl>
        </details>
      )}
    </div>
  );
}

export const taskStatusView = (task: SeoTask) => (task.execution ? executionView(task.execution) : statusView(task));

/**
 * One task in the list. Manual tasks change status here, as before. An executable (WordPress) task is labelled from
 * execution.state and opens its panel; without a working WordPress connection it can still be marked done by hand.
 */
export function TaskCard({ projectId, task, canEdit, wpConnected }: { projectId: string; task: SeoTask; canEdit: boolean; wpConnected: boolean }) {
  const [editing, setEditing] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const transition = useTransitionTask(projectId);
  const update = useUpdateTask(projectId);
  const execution = task.execution;
  const status = taskStatusView(task);
  const manualActions = !execution ? taskActions(task) : wpConnected ? [] : taskActions(task).filter((action) => action.to !== 'rejected');
  const error = transition.error ?? update.error;
  return (
    <li className="space-y-3 py-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <div className="min-w-0 flex-1 basis-60">
          <h3 className="text-base font-semibold text-primary">{task.title}</h3>
          <p className="text-xs text-muted">
            {HORIZON_LABELS[task.horizon]} · {SOURCE_LABELS[task.source]}{task.effort ? ` · ${task.effort} effort` : ''} · updated {formatDateTime(task.updated_at)}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <PriorityPill priority={task.priority} />
          <Badge title={status.detail} variant={TONE_BADGE[status.tone]}>{status.label}<span className="sr-only">. {status.detail}</span></Badge>
        </div>
      </div>
      {editing ? (
        <EditForm task={task} pending={update.isPending} onCancel={() => setEditing(false)}
          onSave={(changes) => update.mutate({ id: task.id, changes }, { onSuccess: () => setEditing(false) })} />
      ) : <TaskDetails projectId={projectId} task={task} />}
      {execution && task.action_type && (
        <p className="break-words text-xs text-secondary">
          {ACTION_LABELS[task.action_type]} in WordPress · {execution.proposed_value ? `Proposed: “${execution.proposed_value}”` : 'No value proposed yet'}
        </p>
      )}
      {!execution && task.status === 'applied' && task.completion_source === 'manual' && (
        <p className="text-xs text-secondary">{status.detail} Check the page yourself, or re-run the Website Audit to see whether the related finding is gone.</p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {execution && <Button asChild size="sm" variant="outline"><Link to={{ search: `?task=${task.id}` }}>Open task<span className="sr-only">: {task.title}</span></Link></Button>}
        {canEdit && !editing && manualActions.map((action) => (
          <Button key={action.to} size="sm" variant={action.to === 'rejected' ? 'ghost' : 'outline'}
            disabled={transition.isPending} onClick={() => transition.mutate({ id: task.id, to: action.to })}>{action.label}</Button>
        ))}
        {canEdit && !editing && <Button size="sm" variant="ghost" onClick={() => setEditing(true)}>Edit</Button>}
        <Button size="sm" variant="ghost" aria-expanded={showHistory} onClick={() => setShowHistory((value) => !value)}>History</Button>
      </div>
      {showHistory && <History projectId={projectId} taskId={task.id} />}
      {error && <p role="alert" className="text-sm text-critical">{errorMessage(error, 'The task could not be changed.')}</p>}
    </li>
  );
}
