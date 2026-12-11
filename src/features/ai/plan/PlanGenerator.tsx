import { ListPlus } from 'lucide-react';
import { Section } from '@/src/components/shared/Section';
import { Button } from '@/src/components/ui/button';
import type { AiGeneration } from '@/src/lib/api/aiSchemas';
import { errorMessage } from '@/src/features/audit/useAudit';
import { useCreateTask } from '../useAi';
import { AiResultBody, GenerateButton, useAiResult } from '../components/AiGeneration';
import { AiLabel } from '../components/AiMeta';
import { AI_LIST_CLASS, Fact, RecommendationCard } from '../components/RecommendationCard';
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
      {add.isError && <span role="alert" className="text-xs text-critical">{errorMessage(add.error, 'Could not add the task.')}</span>}
    </>
  );
}

function PlanTasks({ plan, projectId, canEdit }: { plan: Plan; projectId: string; canEdit: boolean }) {
  const tasks = plan.output.tasks.map((task, index) => ({ task, index }));
  return (
    <div className="space-y-6">
      {(['now', 'week', 'month'] as const).map((horizon) => {
        const group = tasks.filter(({ task }) => task.horizon === horizon);
        if (group.length === 0) return null;
        return (
          <section key={horizon} className="space-y-2" aria-label={HORIZON_LABELS[horizon]}>
            <h3 className="text-sm font-semibold text-primary">{HORIZON_LABELS[horizon]}</h3>
            <div className={AI_LIST_CLASS}>
              {group.map(({ task, index }) => (
                <RecommendationCard key={index} item={task} sources={plan.sources} projectId={projectId}
                  facts={(
                    <>
                      {task.expected_outcome && <Fact label="Expected outcome">{task.expected_outcome}</Fact>}
                      <Fact label="Effort">{task.effort}{task.dependencies.length > 0 ? `, after: ${task.dependencies.join('; ')}` : ''}</Fact>
                    </>
                  )}
                  actions={canEdit ? <AddButton projectId={projectId} generationId={plan.id} index={index} /> : undefined} />
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}

/** AI SEO Action Plan proposal: tasks for now, this week and this month. A proposal only, until a person adds a task. */
export function PlanGenerator({ projectId, canEdit }: { projectId: string; canEdit: boolean }) {
  const result = useAiResult(projectId, 'plan');
  return (
    <Section title="AI plan proposal" meta={<AiLabel />}
      description="A prioritized proposal from the project's evidence. Add the tasks you agree with to your list."
      actions={<GenerateButton result={result} idleLabel="Generate plan" />}>
      <AiResultBody result={result} pendingText="Building a plan from the project evidence. This usually takes 10 to 40 seconds."
        loadingLabel="Loading the stored plan" loadError="Could not load the stored plan." empty="No AI plan has been generated yet.">
        {(plan) => (plan.output.tasks.length === 0 ? <p className="text-sm text-secondary">No task was supported by the evidence.</p>
          : <PlanTasks plan={plan} projectId={projectId} canEdit={canEdit} />)}
      </AiResultBody>
    </Section>
  );
}
