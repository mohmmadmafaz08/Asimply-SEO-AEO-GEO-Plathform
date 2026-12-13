import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Plus } from 'lucide-react';
import { PageHeader } from '@/src/components/layout/PageHeader';
import { Notice } from '@/src/components/shared/Notice';
import { Section } from '@/src/components/shared/Section';
import { ErrorState } from '@/src/components/shared/States';
import { Button } from '@/src/components/ui/button';
import { Input } from '@/src/components/ui/input';
import { Skeleton } from '@/src/components/ui/skeleton';
import { Textarea } from '@/src/components/ui/textarea';
import { errorMessage } from '@/src/features/audit/useAudit';
import { ToggleChip } from '@/src/features/seo/components/primitives';
import { canEditProject, useWorkspace } from '@/src/features/workspace/ProjectWorkspace';
import { projectPath } from '@/src/features/workspace/sections';
import { connectionView, type WpView } from '@/src/features/wordpress/connectionModel';
import { useWordpressStatus } from '@/src/features/wordpress/useWordpress';
import { AI_LIST_CLASS } from '../components/RecommendationCard';
import { SavedSuggestions } from '../optimize/SavedSuggestions';
import { useCreateTask, useTasks } from '../useAi';
import { BUSY_STATES, VERIFIED_MEANING } from './executionState';
import { PlanGenerator } from './PlanGenerator';
import { TaskCard } from './TaskCard';
import { TaskPanel } from './TaskPanel';
import { HORIZON_LABELS, statusView, taskGroup, type TaskFilter } from './taskStatus';
import { useBusyRefresh } from './useBusyRefresh';

const FILTER_LABELS: Record<TaskFilter, string> = { open: 'Open', done: 'Done', rejected: 'Closed' };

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

/** Shown when the plan has WordPress tasks but Asimply cannot apply them: the tasks stay usable by hand. */
function WordpressNotice({ projectId, view, error }: { projectId: string; view: WpView | null; error: string | null }) {
  if (view?.kind === 'connected') return null;
  const connect = view && (view.kind === 'not_connected' || view.kind === 'reauth')
    ? <Button asChild size="sm" variant="outline"><Link to={projectPath(projectId, 'settings', 'integrations')}>Connect WordPress</Link></Button>
    : view ? <Button asChild size="sm" variant="ghost"><Link to={projectPath(projectId, 'settings', 'integrations')}>See the WordPress connection</Link></Button>
    : undefined;
  return (
    <Notice role="note" title={error ? 'The WordPress connection could not be loaded' : `WordPress: ${view?.label ?? 'checking…'}`} action={connect}>
      {error ?? `${view?.detail ?? ''} Tasks that change an SEO title or meta description stay visible: you can make the change yourself and mark them done.`}
    </Notice>
  );
}

/** The Action Plan: an AI proposal, the team's tasks with an honest completion status, and saved AI suggestions. */
export function ActionPlan() {
  const { project, role } = useWorkspace();
  const canEdit = canEditProject(role);
  const tasks = useTasks(project.id);
  const [params, setParams] = useSearchParams();
  const [filter, setFilter] = useState<TaskFilter>('open');
  const [adding, setAdding] = useState(false);
  const all = tasks.data ?? [];
  const hasExecutable = all.some((task) => task.action_type !== null);
  const wp = useWordpressStatus(project.id, hasExecutable);
  const wpView = wp.data ? connectionView(wp.data) : null;
  useBusyRefresh(project.id, all.some((task) => task.execution !== null && BUSY_STATES.has(task.execution.state)));
  const taskId = params.get('task');
  const shown = all.filter((task) => taskGroup(task) === filter)
    .sort((a, b) => ['now', 'week', 'month'].indexOf(a.horizon) - ['now', 'week', 'month'].indexOf(b.horizon)
      || ['high', 'medium', 'low'].indexOf(a.priority) - ['high', 'medium', 'low'].indexOf(b.priority));
  const closePanel = () => setParams((latest) => {
    const next = new URLSearchParams(latest);
    next.delete('task');
    return next;
  });

  return (
    <div className="space-y-10">
      <PageHeader title="Action Plan"
        description={`What to change on ${project.domain}, in order. Asimply changes your website only for WordPress tasks (SEO title and meta description) after an owner or admin approved the exact value; everything else you change yourself.`} />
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
          {hasExecutable && !wp.isPending && (
            <WordpressNotice projectId={project.id} view={wpView} error={wp.isError ? errorMessage(wp.error, 'Could not load the WordPress connection.') : null} />
          )}
          {adding && <ManualTask projectId={project.id} onClose={() => setAdding(false)} />}
          {tasks.isPending ? <div role="status" aria-label="Loading tasks" className="space-y-2"><Skeleton className="h-24 w-full" /><Skeleton className="h-24 w-full" /></div>
            : tasks.isError ? <ErrorState title="Could not load the Action Plan" message={errorMessage(tasks.error, 'Tasks could not be loaded.')} onRetry={() => void tasks.refetch()} />
            : shown.length === 0 ? (
              <p className="rounded-lg border border-line px-4 py-6 text-sm text-secondary">
                {filter === 'open' ? 'No open tasks. Generate an AI plan below, add an opportunity from SEO Intelligence, or add a task yourself.'
                  : filter === 'done' ? 'No task has been completed yet.' : 'No closed tasks.'}
              </p>
            ) : (
              (filter === 'open' ? (['now', 'week', 'month'] as const) : [null]).map((horizon) => {
                const group = horizon ? shown.filter((task) => task.horizon === horizon) : shown;
                if (group.length === 0) return null;
                return (
                  <div key={horizon ?? 'all'}>
                    {horizon && <p className="mb-2 text-sm font-medium text-secondary">{HORIZON_LABELS[horizon]}</p>}
                    <ul className={AI_LIST_CLASS}>
                      {group.map((task) => <TaskCard key={task.id} projectId={project.id} task={task} canEdit={canEdit} wpConnected={wpView?.kind === 'connected'} />)}
                    </ul>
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
              {' '}(applied by an integration and re-checked on the live page) and Rejected. WordPress tasks show the state Asimply recorded:
              needs a value, awaiting approval, approved, applying, applied · not verified, verified, conflict, failed, rolled back or rejected. {VERIFIED_MEANING}
            </p>
          </details>
        </div>
      </Section>
      <PlanGenerator projectId={project.id} canEdit={canEdit} />
      <Section title="Saved AI suggestions and briefs">
        <SavedSuggestions projectId={project.id} canEdit={canEdit} empty="Nothing saved yet. Save suggestions from a page in SEO Intelligence, or briefs from the AI strategy." />
      </Section>
      <TaskPanel projectId={project.id} taskId={taskId} tasks={tasks} role={role} wp={wpView} onClose={closePanel} />
    </div>
  );
}
