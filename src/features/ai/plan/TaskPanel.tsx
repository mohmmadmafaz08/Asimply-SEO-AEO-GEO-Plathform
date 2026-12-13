import type { UseQueryResult } from '@tanstack/react-query';
import { Badge } from '@/src/components/ui/badge';
import type { SeoTask } from '@/src/lib/api/aiSchemas';
import type { OrganizationRole } from '@/src/lib/api/workspaceDataApi';
import { errorMessage } from '@/src/features/audit/useAudit';
import { DetailSection } from '@/src/features/audit/components/primitives';
import { InlineError, InlineLoading } from '@/src/features/audit/components/states';
import { DetailSheet } from '@/src/features/seo/details/shared';
import type { WpView } from '@/src/features/wordpress/connectionModel';
import { ExecutableTask } from './ExecutableTask';
import { ACTION_LABELS, TONE_BADGE } from './executionState';
import { TaskDetails, taskStatusView } from './TaskCard';
import { SOURCE_LABELS } from './taskStatus';
import { TaskTimeline } from './TaskTimeline';

/** The task panel (?task=<id> on the Action Plan): an executable task's preview and approvals, or a manual task's details. */
export function TaskPanel({ projectId, taskId, tasks, role, wp, onClose }: {
  projectId: string; taskId: string | null; tasks: UseQueryResult<SeoTask[]>; role: OrganizationRole; wp: WpView | null; onClose: () => void;
}) {
  const task = tasks.data?.find((item) => item.id === taskId) ?? null;
  const status = task ? taskStatusView(task) : null;
  const kind = task ? (task.action_type ? `${ACTION_LABELS[task.action_type]} · WordPress` : SOURCE_LABELS[task.source]) : null;
  return (
    <DetailSheet open={taskId !== null} onClose={onClose} title={task ? task.title : tasks.isPending ? 'Task' : 'Task not found'}
      subtitle={task && status && (
        <span className="inline-flex flex-wrap items-center gap-2">
          <Badge variant={TONE_BADGE[status.tone]}>{status.label}</Badge>
          <span>{kind}{task.execution ? ` · revision ${task.execution.revision}` : ''}</span>
        </span>
      )}>
      {tasks.isPending ? <InlineLoading label="Loading task" />
        : tasks.isError ? <InlineError message={errorMessage(tasks.error, 'Could not load the Action Plan.')} onRetry={() => void tasks.refetch()} />
        : !task ? <p className="text-sm text-secondary">This task does not exist in this project, or it was removed.</p>
        : task.execution ? <ExecutableTask key={task.id} projectId={projectId} task={{ ...task, execution: task.execution }} role={role} wp={wp} />
        : (
          <>
            <p className="text-sm text-secondary">{status?.detail}</p>
            <TaskDetails projectId={projectId} task={task} />
            <DetailSection title="Activity"><TaskTimeline projectId={projectId} taskId={task.id} /></DetailSection>
          </>
        )}
    </DetailSheet>
  );
}
