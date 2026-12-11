import { ListPlus, RefreshCw, Sparkles } from 'lucide-react';
import { Button } from '@/src/components/ui/button';
import type { AiGeneration } from '@/src/lib/api/aiSchemas';
import { errorMessage } from '@/src/features/audit/useAudit';
import { InlineError, InlineLoading } from '@/src/features/audit/components/states';
import { aiGate } from '../links';
import { useAiStatus, useCreateTask, useGenerate, useLatestGeneration } from '../useAi';
import { AiLabel, GateNote, GenerationMeta, Limitations, UsageText } from '../components/AiMeta';
import { RecommendationCard } from '../components/RecommendationCard';
import { HORIZON_LABELS } from './taskStatus';

type Plan = AiGeneration<'plan'>;

function AddButton({ projectId, generationId, index }: { projectId: string; generationId: string; index: number }) {
  const add = useCreateTask(projectId);
  return (
    <>
      <Button size="sm" variant="outline" disabled={add.isPending || add.isSuccess} onClick={() => add.mutate({ type: 'plan', generationId, index })}>
        <ListPlus className="h-3.5 w-3.5" aria-hidden="true" />
        {add.isSuccess ? (add.data.created ? 'Added' : 'Already in your tasks') : add.isPending ? 'Adding…' : 'Add to my tasks'}
      </Button>
      {add.isError && <span role="alert" className="text-[12px] text-[var(--critical)]">{errorMessage(add.error, 'Could not add the task.')}</span>}
    </>
  );
}

function PlanTasks({ plan, projectId, canEdit }: { plan: Plan; projectId: string; canEdit: boolean }) {
  const tasks = plan.output.tasks.map((task, index) => ({ task, index }));
  return (
    <div className="space-y-4">
      {(['now', 'week', 'month'] as const).map((horizon) => {
        const group = tasks.filter(({ task }) => task.horizon === horizon);
        if (group.length === 0) return null;
        return (
          <section key={horizon} className="space-y-2" aria-label={HORIZON_LABELS[horizon]}>
            <h3 className="text-[13px] font-semibold text-[var(--text-primary)]">{HORIZON_LABELS[horizon]}</h3>
            {group.map(({ task, index }) => (
              <RecommendationCard key={index} item={task} sources={plan.sources} projectId={projectId}
                extra={(
                  <div className="space-y-1 text-[12px] text-[var(--text-secondary)]">
                    <p>Effort: {task.effort}{task.dependencies.length > 0 ? ` · after: ${task.dependencies.join('; ')}` : ''}</p>
                    {task.expected_outcome && <p>Expected outcome: {task.expected_outcome}</p>}
                  </div>
                )}
                actions={canEdit ? <AddButton projectId={projectId} generationId={plan.id} index={index} /> : undefined} />
            ))}
          </section>
        );
      })}
    </div>
  );
}

/** AI SEO Action Plan proposal: tasks for now, this week and this month. A proposal only, until a person adds a task. */
export function PlanGenerator({ projectId, canEdit }: { projectId: string; canEdit: boolean }) {
  const status = useAiStatus(projectId);
  const latest = useLatestGeneration(projectId, 'plan');
  const run = useGenerate(projectId, 'plan');
  const gate = aiGate(status.data);
  const plan = run.data?.generation ?? latest.data ?? null;
  return (
    <section aria-label="AI plan proposal" className="space-y-3 rounded-[10px] border border-[var(--border)] p-4">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 basis-64 space-y-1">
          <div className="flex items-center gap-2"><h2 className="text-[14px] font-semibold text-[var(--text-primary)]">AI plan proposal</h2><AiLabel /></div>
          <p className="text-[12px] text-[var(--text-secondary)]">A prioritized proposal from the project's evidence. Add the tasks you agree with to your list.</p>
        </div>
        <div className="ml-auto flex shrink-0 flex-col items-end gap-1">
          <Button size="sm" variant={plan ? 'outline' : 'default'} disabled={!gate.canRun || run.isPending} onClick={() => run.mutate()}>
            {plan ? <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" /> : <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />}
            {run.isPending ? 'Generating…' : plan ? 'Regenerate' : 'Generate plan'}
          </Button>
          {status.data && <UsageText status={status.data} />}
        </div>
      </header>
      <GateNote reason={gate.reason} />
      {run.isError && <p role="alert" className="text-[13px] text-[var(--critical)]">{errorMessage(run.error, 'The AI request failed.')}</p>}
      {latest.isPending ? <InlineLoading label="Loading the stored plan" />
        : latest.isError ? <InlineError message={errorMessage(latest.error, 'Could not load the stored plan.')} onRetry={() => void latest.refetch()} />
        : !plan ? <p className="text-[13px] text-[var(--text-secondary)]">No AI plan has been generated yet.</p>
        : (
          <div className="space-y-4">
            {plan.output.tasks.length === 0 ? <p className="text-[13px] text-[var(--text-secondary)]">No task was supported by the evidence.</p>
              : <PlanTasks plan={plan} projectId={projectId} canEdit={canEdit} />}
            <Limitations items={plan.output.limitations} />
            <GenerationMeta generation={plan} />
          </div>
        )}
    </section>
  );
}
