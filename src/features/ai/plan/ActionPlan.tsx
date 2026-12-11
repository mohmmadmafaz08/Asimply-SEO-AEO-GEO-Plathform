import { useState } from 'react';
import { Plus } from 'lucide-react';
import { ErrorState } from '@/src/components/shared/States';
import { Button } from '@/src/components/ui/button';
import { Input } from '@/src/components/ui/input';
import { Skeleton } from '@/src/components/ui/skeleton';
import { Textarea } from '@/src/components/ui/textarea';
import { errorMessage } from '@/src/features/audit/useAudit';
import { ToggleChip } from '@/src/features/seo/components/primitives';
import { canEditProject, useWorkspace } from '@/src/features/workspace/ProjectWorkspace';
import { SavedSuggestions } from '../optimize/SavedSuggestions';
import { useCreateTask, useTasks } from '../useAi';
import { PlanGenerator } from './PlanGenerator';
import { TaskCard } from './TaskCard';
import { HORIZON_LABELS, statusView, taskGroup, type TaskFilter } from './taskStatus';

const FILTER_LABELS: Record<TaskFilter, string> = { open: 'Open', done: 'Done', rejected: 'Rejected' };

function ManualTask({ projectId }: { projectId: string }) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [action, setAction] = useState('');
  const create = useCreateTask(projectId);
  if (!open) return <Button size="sm" variant="outline" onClick={() => setOpen(true)}><Plus className="h-3.5 w-3.5" aria-hidden="true" />Add a task</Button>;
  return (
    <form className="space-y-2 rounded-[8px] border border-[var(--border)] p-3" onSubmit={(event) => {
      event.preventDefault();
      create.mutate({ type: 'manual', title: title.trim(), action: action.trim(), priority: 'medium', horizon: 'week' },
        { onSuccess: () => { setOpen(false); setTitle(''); setAction(''); create.reset(); } });
    }}>
      <label className="block text-[12px] text-[var(--text-secondary)]">Title<Input value={title} maxLength={200} onChange={(event) => setTitle(event.target.value)} /></label>
      <label className="block text-[12px] text-[var(--text-secondary)]">What to do<Textarea value={action} maxLength={2000} rows={3} onChange={(event) => setAction(event.target.value)} /></label>
      <div className="flex gap-2">
        <Button size="sm" type="submit" disabled={create.isPending || !title.trim() || !action.trim()}>Add task</Button>
        <Button size="sm" variant="ghost" type="button" onClick={() => setOpen(false)}>Cancel</Button>
      </div>
      {create.isError && <p role="alert" className="text-[12px] text-[var(--critical)]">{errorMessage(create.error, 'Could not add the task.')}</p>}
    </form>
  );
}

/** The Action Plan: an AI proposal, the team's tasks with an honest completion status, and saved AI suggestions. */
export function ActionPlan() {
  const { project, role } = useWorkspace();
  const canEdit = canEditProject(role);
  const tasks = useTasks(project.id);
  const [filter, setFilter] = useState<TaskFilter>('open');
  const all = tasks.data ?? [];
  const shown = all.filter((task) => taskGroup(task) === filter)
    .sort((a, b) => ['now', 'week', 'month'].indexOf(a.horizon) - ['now', 'week', 'month'].indexOf(b.horizon)
      || ['high', 'medium', 'low'].indexOf(a.priority) - ['high', 'medium', 'low'].indexOf(b.priority));

  return (
    <div className="space-y-6">
      <header className="space-y-1 border-b border-[var(--border)] pb-5">
        <h1 className="font-display text-[24px] font-semibold leading-8 tracking-tight text-[var(--text-primary)]">Action Plan</h1>
        <p className="text-[14px] leading-5 text-[var(--text-secondary)]">
          What to change on {project.domain}, in order. Asimply does not change your website: you make the changes, and a task is only shown as
          verified after an integration applied it and the live page was re-checked.
        </p>
      </header>
      <PlanGenerator projectId={project.id} canEdit={canEdit} />
      <section aria-label="Tasks" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-[14px] font-semibold text-[var(--text-primary)]">Tasks</h2>
            <div className="flex gap-1.5" role="group" aria-label="Task status">
              {(Object.keys(FILTER_LABELS) as TaskFilter[]).map((key) => (
                <ToggleChip key={key} pressed={filter === key} onClick={() => setFilter(key)}>
                  {FILTER_LABELS[key]} <span className="tabular-nums text-[var(--text-muted)]">{all.filter((task) => taskGroup(task) === key).length}</span>
                </ToggleChip>
              ))}
            </div>
          </div>
          {canEdit && <ManualTask projectId={project.id} />}
        </div>
        <p className="text-[12px] text-[var(--text-secondary)]">
          Statuses: {['suggested', 'in_progress'].map((status) => statusView({ status: status as 'suggested', completion_source: null }).label).join(', ')},
          {' '}{statusView({ status: 'applied', completion_source: 'manual' }).label} (a person marked it done),
          {' '}{statusView({ status: 'applied', completion_source: 'integration' }).label}, {statusView({ status: 'verified', completion_source: 'integration' }).label}
          {' '}(applied by an integration and re-checked on the live page) and Rejected. No integration writes to websites yet.
        </p>
        {tasks.isPending ? <div role="status" aria-label="Loading tasks" className="space-y-2"><Skeleton className="h-24 w-full" /><Skeleton className="h-24 w-full" /></div>
          : tasks.isError ? <ErrorState title="Could not load the Action Plan" message={errorMessage(tasks.error, 'Tasks could not be loaded.')} onRetry={() => void tasks.refetch()} />
          : shown.length === 0 ? (
            <p className="text-[13px] text-[var(--text-secondary)]">
              {filter === 'open' ? 'No open tasks. Generate an AI plan above, add an opportunity from SEO Intelligence, or add a task yourself.'
                : filter === 'done' ? 'No task has been completed yet.' : 'No rejected tasks.'}
            </p>
          ) : (
            (filter === 'open' ? (['now', 'week', 'month'] as const) : [null]).map((horizon) => {
              const group = horizon ? shown.filter((task) => task.horizon === horizon) : shown;
              if (group.length === 0) return null;
              return (
                <div key={horizon ?? 'all'} className="space-y-1.5">
                  {horizon && <h3 className="mt-3 text-[12px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]">{HORIZON_LABELS[horizon]}</h3>}
                  <ul className="space-y-2">{group.map((task) => <TaskCard key={task.id} projectId={project.id} task={task} canEdit={canEdit} />)}</ul>
                </div>
              );
            })
          )}
      </section>
      <section aria-label="Saved AI suggestions and briefs" className="space-y-2">
        <h2 className="text-[14px] font-semibold text-[var(--text-primary)]">Saved AI suggestions and briefs</h2>
        <SavedSuggestions projectId={project.id} canEdit={canEdit} empty="Nothing saved yet. Save suggestions from a page in SEO Intelligence, or briefs from the AI strategy." />
      </section>
    </div>
  );
}
