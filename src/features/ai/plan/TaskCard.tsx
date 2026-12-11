import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '@/src/components/ui/button';
import { Input } from '@/src/components/ui/input';
import { Textarea } from '@/src/components/ui/textarea';
import type { SeoTask } from '@/src/lib/api/aiSchemas';
import type { TaskChanges } from '@/src/lib/api/aiApi';
import { cn, formatDateTime } from '@/src/lib/utils';
import { errorMessage } from '@/src/features/audit/useAudit';
import { PriorityPill } from '@/src/features/seo/components/primitives';
import { seoPath } from '@/src/features/seo/seoParams';
import { useTaskEvents, useTransitionTask, useUpdateTask } from '../useAi';
import { HORIZON_LABELS, SOURCE_LABELS, statusView, taskActions } from './taskStatus';

const TONE: Record<string, string> = {
  neutral: 'border-[var(--border)] text-[var(--text-secondary)]', active: 'border-[var(--accent)] text-[var(--accent)]',
  done: 'border-[var(--medium)] text-[var(--text-primary)]', verified: 'border-[var(--success)] text-[var(--success)]',
  closed: 'border-[var(--border)] text-[var(--text-muted)]',
};

function History({ projectId, taskId }: { projectId: string; taskId: string }) {
  const events = useTaskEvents(projectId, taskId);
  if (events.isPending) return <p className="text-[12px] text-[var(--text-secondary)]">Loading history…</p>;
  if (events.isError) return <p className="text-[12px] text-[var(--critical)]">{errorMessage(events.error, 'Could not load the task history.')}</p>;
  return (
    <ol className="space-y-0.5 text-[12px] text-[var(--text-secondary)]">
      {events.data.map((event) => (
        <li key={event.id}>
          {formatDateTime(event.created_at)}: {event.event === 'created' ? 'Created' : event.event === 'edited' ? 'Edited'
            : `${statusView({ status: (event.from_status ?? 'suggested') as SeoTask['status'], completion_source: null }).label} → ${statusView({
              status: (event.to_status ?? 'suggested') as SeoTask['status'], completion_source: event.completion_source as SeoTask['completion_source'] }).label}`}
        </li>
      ))}
    </ol>
  );
}

function EditForm({ task, onSave, onCancel, pending }: { task: SeoTask; onSave: (changes: TaskChanges) => void; onCancel: () => void; pending: boolean }) {
  const [title, setTitle] = useState(task.title);
  const [action, setAction] = useState(task.action);
  const [notes, setNotes] = useState(task.notes ?? '');
  const [horizon, setHorizon] = useState(task.horizon);
  const [priority, setPriority] = useState(task.priority);
  const select = 'h-8 rounded-[6px] border border-[var(--border)] bg-[var(--bg)] px-2 text-[12px] text-[var(--text-primary)]';
  return (
    <form className="space-y-2" onSubmit={(event) => { event.preventDefault(); onSave({ title, action, notes, horizon, priority }); }}>
      <label className="block text-[12px] text-[var(--text-secondary)]">Title<Input value={title} maxLength={200} onChange={(event) => setTitle(event.target.value)} /></label>
      <label className="block text-[12px] text-[var(--text-secondary)]">What to do<Textarea value={action} maxLength={2000} onChange={(event) => setAction(event.target.value)} /></label>
      <label className="block text-[12px] text-[var(--text-secondary)]">Notes<Textarea value={notes} maxLength={2000} rows={2} onChange={(event) => setNotes(event.target.value)} /></label>
      <div className="flex flex-wrap gap-3 text-[12px] text-[var(--text-secondary)]">
        <label className="flex items-center gap-1.5">When<select className={select} value={horizon} onChange={(event) => setHorizon(event.target.value as SeoTask['horizon'])}>
          <option value="now">Now</option><option value="week">This week</option><option value="month">This month</option></select></label>
        <label className="flex items-center gap-1.5">Priority<select className={select} value={priority} onChange={(event) => setPriority(event.target.value as SeoTask['priority'])}>
          <option value="high">High</option><option value="medium">Medium</option><option value="low">Low</option></select></label>
      </div>
      <div className="flex gap-2"><Button size="sm" type="submit" disabled={pending || !title.trim() || !action.trim()}>Save</Button>
        <Button size="sm" variant="ghost" type="button" onClick={onCancel}>Cancel</Button></div>
    </form>
  );
}

export function TaskCard({ projectId, task, canEdit }: { projectId: string; task: SeoTask; canEdit: boolean }) {
  const [editing, setEditing] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const transition = useTransitionTask(projectId);
  const update = useUpdateTask(projectId);
  const status = statusView(task);
  const error = transition.error ?? update.error;
  return (
    <li className="space-y-2.5 rounded-[8px] border border-[var(--border)] bg-[var(--bg)] p-3.5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h3 className="min-w-0 flex-1 text-[14px] font-semibold leading-5 text-[var(--text-primary)]">{task.title}</h3>
        <div className="flex flex-wrap items-center gap-1.5">
          <PriorityPill priority={task.priority} />
          <span title={status.detail} className={cn('rounded-[4px] border px-1.5 py-0.5 text-[11px] font-medium', TONE[status.tone])}>
            {status.label}<span className="sr-only">. {status.detail}</span>
          </span>
        </div>
      </div>
      <p className="text-[12px] text-[var(--text-secondary)]">
        {HORIZON_LABELS[task.horizon]} · {SOURCE_LABELS[task.source]}{task.effort ? ` · ${task.effort} effort` : ''} · updated {formatDateTime(task.updated_at)}
      </p>
      {editing ? (
        <EditForm task={task} pending={update.isPending} onCancel={() => setEditing(false)}
          onSave={(changes) => update.mutate({ id: task.id, changes }, { onSuccess: () => setEditing(false) })} />
      ) : (
        <dl className="space-y-2 text-[13px]">
          {task.page_display && (
            <div><dt className="text-[11px] font-medium uppercase tracking-wide text-[var(--text-muted)]">Page</dt>
              <dd className="break-all font-mono text-[12px] text-[var(--text-primary)]">
                {task.page_key_hex ? <Link className="text-[var(--accent)] hover:underline" to={seoPath(projectId, 'pages', undefined, { page: task.page_key_hex })}>{task.page_display}</Link> : task.page_display}
              </dd></div>
          )}
          <div><dt className="text-[11px] font-medium uppercase tracking-wide text-[var(--text-muted)]">What to do</dt>
            <dd className="whitespace-pre-line text-[var(--text-primary)]">{task.action}</dd></div>
          {task.rationale && <div><dt className="text-[11px] font-medium uppercase tracking-wide text-[var(--text-muted)]">Why</dt>
            <dd className="whitespace-pre-line text-[var(--text-primary)]">{task.rationale}</dd></div>}
          {task.expected_outcome && <div><dt className="text-[11px] font-medium uppercase tracking-wide text-[var(--text-muted)]">Expected outcome</dt>
            <dd className="text-[var(--text-primary)]">{task.expected_outcome}</dd></div>}
          {task.verification_method && <div><dt className="text-[11px] font-medium uppercase tracking-wide text-[var(--text-muted)]">How to verify</dt>
            <dd className="text-[var(--text-primary)]">{task.verification_method}</dd></div>}
          {task.notes && <div><dt className="text-[11px] font-medium uppercase tracking-wide text-[var(--text-muted)]">Notes</dt>
            <dd className="whitespace-pre-line text-[var(--text-primary)]">{task.notes}</dd></div>}
          {task.dependencies.length > 0 && <p className="text-[12px] text-[var(--text-secondary)]">After: {task.dependencies.join('; ')}</p>}
        </dl>
      )}
      {task.status === 'applied' && task.completion_source === 'manual' && (
        <p className="text-[12px] text-[var(--text-secondary)]">{status.detail} Check the page yourself, or re-run the Website Audit to see whether the related finding is gone.</p>
      )}
      <div className="flex flex-wrap items-center gap-2 border-t border-[var(--border)] pt-2.5">
        {canEdit && !editing && taskActions(task).map((action) => (
          <Button key={action.to} size="sm" variant={action.to === 'applied' ? 'default' : action.to === 'rejected' ? 'ghost' : 'outline'}
            disabled={transition.isPending} onClick={() => transition.mutate({ id: task.id, to: action.to })}>{action.label}</Button>
        ))}
        {canEdit && !editing && <Button size="sm" variant="ghost" onClick={() => setEditing(true)}>Edit</Button>}
        <Button size="sm" variant="ghost" aria-expanded={showHistory} onClick={() => setShowHistory((value) => !value)}>History</Button>
      </div>
      {showHistory && <History projectId={projectId} taskId={task.id} />}
      {error && <p role="alert" className="text-[12px] text-[var(--critical)]">{errorMessage(error, 'The task could not be changed.')}</p>}
    </li>
  );
}
