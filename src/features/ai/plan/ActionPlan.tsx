import { useState } from 'react';
import { Plus } from 'lucide-react';
import { PageHeader } from '@/src/components/layout/PageHeader';
import { Section } from '@/src/components/shared/Section';
import { ErrorState } from '@/src/components/shared/States';
import { Button } from '@/src/components/ui/button';
import { Input } from '@/src/components/ui/input';
import { Skeleton } from '@/src/components/ui/skeleton';
import { Textarea } from '@/src/components/ui/textarea';
import { errorMessage } from '@/src/features/audit/useAudit';
import { ToggleChip } from '@/src/features/seo/components/primitives';
import { canEditProject, useWorkspace } from '@/src/features/workspace/ProjectWorkspace';
import { AI_LIST_CLASS } from '../components/RecommendationCard';
import { SavedSuggestions } from '../optimize/SavedSuggestions';
import { useCreateTask, useTasks } from '../useAi';
import { PlanGenerator } from './PlanGenerator';
import { TaskCard } from './TaskCard';
import { HORIZON_LABELS, statusView, taskGroup, type TaskFilter } from './taskStatus';

const FILTER_LABELS: Record<TaskFilter, string> = { open: 'Open', done: 'Done', rejected: 'Rejected' };

function ManualTask({ projectId, onClose }: { projectId: string; onClose: () => void }) {
  const [title, setTitle] = useState('');
  const [action, setAction] = useState('');
  const create = useCreateTask(projectId);
  return (
    <form className="max-w-2xl space-y-3 rounded-lg bg-subtle p-4" onSubmit={(event) => {
      event.preventDefault();
      create.mutate({ type: 'manual', title: title.trim(), action: action.trim(), priority: 'medium', horizon: 'week' }, { onSuccess: onClose });
    }}>
      <label className="block space-y-1 text-xs text-secondary">Title<Input autoFocus value={title} maxLength={200} onChange={(event) => setTitle(event.target.value)} /></label>
      <label className="block space-y-1 text-xs text-secondary">What to do<Textarea value={action} maxLength={2000} rows={3} onChange={(event) => setAction(event.target.value)} /></label>
      <div className="flex gap-2">
        <Button type="submit" loading={create.isPending} disabled={!title.trim() || !action.trim()}>Add task</Button>
        <Button variant="ghost" type="button" onClick={onClose}>Cancel</Button>
      </div>
      {create.isError && <p role="alert" className="text-sm text-critical">{errorMessage(create.error, 'Could not add the task.')}</p>}
    </form>
  );
}

/** The Action Plan: an AI proposal, the team's tasks with an honest completion status, and saved AI suggestions. */
export function ActionPlan() {
  const { project, role } = useWorkspace();
  const canEdit = canEditProject(role);
  const tasks = useTasks(project.id);
  const [filter, setFilter] = useState<TaskFilter>('open');
  const [adding, setAdding] = useState(false);
  const all = tasks.data ?? [];
  const shown = all.filter((task) => taskGroup(task) === filter)
    .sort((a, b) => ['now', 'week', 'month'].indexOf(a.horizon) - ['now', 'week', 'month'].indexOf(b.horizon)
      || ['high', 'medium', 'low'].indexOf(a.priority) - ['high', 'medium', 'low'].indexOf(b.priority));

  return (
    <div className="space-y-10">
      <PageHeader title="Action Plan"
        description={`What to change on ${project.domain}, in order. Asimply does not change your website: you make the changes, and a task is only shown as verified after an integration applied it and the live page was re-checked.`} />
      <Section title="Tasks"
        meta={(
          <div className="flex flex-wrap gap-1.5 sm:ml-2" role="group" aria-label="Task status">
            {(Object.keys(FILTER_LABELS) as TaskFilter[]).map((key) => (
              <ToggleChip key={key} pressed={filter === key} onClick={() => setFilter(key)}>
                {FILTER_LABELS[key]} <span className="font-normal tabular-nums">{all.filter((task) => taskGroup(task) === key).length}</span>
              </ToggleChip>
            ))}
          </div>
        )}
        actions={canEdit && !adding && <Button variant="outline" onClick={() => setAdding(true)}><Plus className="h-3.5 w-3.5" aria-hidden="true" />Add a task</Button>}>
        <div className="space-y-5">
          {adding && <ManualTask projectId={project.id} onClose={() => setAdding(false)} />}
          {tasks.isPending ? <div role="status" aria-label="Loading tasks" className="space-y-2"><Skeleton className="h-24 w-full" /><Skeleton className="h-24 w-full" /></div>
            : tasks.isError ? <ErrorState title="Could not load the Action Plan" message={errorMessage(tasks.error, 'Tasks could not be loaded.')} onRetry={() => void tasks.refetch()} />
            : shown.length === 0 ? (
              <p className="rounded-lg border border-line px-4 py-6 text-sm text-secondary">
                {filter === 'open' ? 'No open tasks. Generate an AI plan below, add an opportunity from SEO Intelligence, or add a task yourself.'
                  : filter === 'done' ? 'No task has been completed yet.' : 'No rejected tasks.'}
              </p>
            ) : (
              (filter === 'open' ? (['now', 'week', 'month'] as const) : [null]).map((horizon) => {
                const group = horizon ? shown.filter((task) => task.horizon === horizon) : shown;
                if (group.length === 0) return null;
                return (
                  <div key={horizon ?? 'all'}>
                    {horizon && <p className="mb-2 text-sm font-medium text-secondary">{HORIZON_LABELS[horizon]}</p>}
                    <ul className={AI_LIST_CLASS}>{group.map((task) => <TaskCard key={task.id} projectId={project.id} task={task} canEdit={canEdit} />)}</ul>
                  </div>
                );
              })
            )}
          <details className="text-xs text-secondary">
            <summary className="w-fit font-medium hover:text-primary">What the statuses mean</summary>
            <p className="mt-1.5 max-w-3xl">
              Statuses: {['suggested', 'in_progress'].map((status) => statusView({ status: status as 'suggested', completion_source: null }).label).join(', ')},
              {' '}{statusView({ status: 'applied', completion_source: 'manual' }).label} (a person marked it done),
              {' '}{statusView({ status: 'applied', completion_source: 'integration' }).label}, {statusView({ status: 'verified', completion_source: 'integration' }).label}
              {' '}(applied by an integration and re-checked on the live page) and Rejected. No integration writes to websites yet.
            </p>
          </details>
        </div>
      </Section>
      <PlanGenerator projectId={project.id} canEdit={canEdit} />
      <Section title="Saved AI suggestions and briefs">
        <SavedSuggestions projectId={project.id} canEdit={canEdit} empty="Nothing saved yet. Save suggestions from a page in SEO Intelligence, or briefs from the AI strategy." />
      </Section>
    </div>
  );
}
