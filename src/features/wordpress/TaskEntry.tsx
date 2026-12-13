import { Link } from 'react-router-dom';
import { ListPlus } from 'lucide-react';
import { Button } from '@/src/components/ui/button';
import type { TaskSource } from '@/src/lib/api/aiApi';
import type { AuditFindingDetail } from '@/src/lib/api/auditSchemas';
import type { SeoTask } from '@/src/lib/api/aiSchemas';
import { errorMessage } from '@/src/features/audit/useAudit';
import { useCreateTask, useTasks } from '@/src/features/ai/useAi';
import { canEditProject, useWorkspace } from '@/src/features/workspace/ProjectWorkspace';
import { projectPath } from '@/src/features/workspace/sections';

// Entry points to executable (WordPress) tasks: "Create task", or "View task" when an open one exists. Creating a task
// changes nothing on the website; the server maps the source to its action and refuses unsupported ones.

export const taskPath = (projectId: string, taskId: string) => `${projectPath(projectId, 'action-plan')}?task=${encodeURIComponent(taskId)}`;

const SUPPORTED_FINDING = /^metadata\.(title|description)\./;
/** Page findings about the title or meta description; a site-wide duplicate finding has no single page to change. */
export const findingSupportsTask = (finding: Pick<AuditFindingDetail, 'rule_id' | 'page'>) => SUPPORTED_FINDING.test(finding.rule_id) && finding.page !== null;

/** The open task created from this source (rejected tasks do not count: a new one may be created). */
export function existingTaskId(tasks: SeoTask[] | undefined, source: SeoTask['source'], ref: string): string | null {
  return tasks?.find((task) => task.source === source && task.source_ref === ref && task.status !== 'rejected' && task.execution?.state !== 'rejected')?.id ?? null;
}

export function TaskEntry({ projectId, from, existingId, canEdit }: { projectId: string; from: TaskSource; existingId: string | null; canEdit: boolean }) {
  const create = useCreateTask(projectId);
  const id = existingId ?? create.data?.id ?? null;
  if (id) return <Link to={taskPath(projectId, id)} className="text-sm font-medium text-accent hover:underline">View task</Link>;
  if (!canEdit) return <span className="text-xs text-muted">An owner, admin or editor can create a task.</span>;
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <Button size="sm" variant="outline" loading={create.isPending} onClick={() => create.mutate(from)}>
        <ListPlus className="h-3.5 w-3.5" aria-hidden="true" />Create task
      </Button>
      {create.isError && <span role="alert" className="text-xs text-critical">{errorMessage(create.error, 'Could not create the task.')}</span>}
    </span>
  );
}

/** Opportunity types about a page's title or snippet (the server accepts these only, with a known page). */
const METADATA_RECOMMENDATIONS = new Set(['weak_metadata', 'metadata_alignment', 'low_ctr']);
export const recommendationSupportsTask = (item: { type: string; subject_page: string | null }) =>
  METADATA_RECOMMENDATIONS.has(item.type) && item.subject_page !== null;

/** On an SEO Intelligence opportunity: a WordPress task for the page's SEO title or its meta description. */
export function RecommendationTaskEntry({ projectId, recommendationId }: { projectId: string; recommendationId: string }) {
  const { role } = useWorkspace();
  const tasks = useTasks(projectId);
  const fields = [['set_seo_title', 'SEO title'], ['set_meta_description', 'Meta description']] as const;
  return (
    <div className="space-y-2">
      <p className="text-sm font-medium text-primary">Change it through WordPress</p>
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
        {fields.map(([actionType, label]) => (
          <span key={actionType} className="inline-flex items-center gap-2 text-sm text-secondary">
            {label}
            <TaskEntry projectId={projectId} from={{ type: 'recommendation', id: recommendationId, actionType }}
              existingId={existingTaskId(tasks.data, 'recommendation', `${recommendationId}:${actionType}`)} canEdit={canEditProject(role)} />
          </span>
        ))}
      </div>
      <p className="text-xs text-muted">The task shows the current and the proposed value. Nothing changes on the website until an owner or admin approves it.</p>
    </div>
  );
}

/** On the audit finding panel: a task to set this page's SEO title or meta description through WordPress. */
export function FindingTaskEntry({ projectId, finding }: { projectId: string; finding: Pick<AuditFindingDetail, 'id' | 'rule_id'> }) {
  const { role } = useWorkspace();
  const tasks = useTasks(projectId);
  const field = finding.rule_id.startsWith('metadata.title.') ? 'SEO title' : 'meta description';
  return (
    <div className="space-y-1">
      <TaskEntry projectId={projectId} from={{ type: 'finding', findingId: finding.id }} existingId={existingTaskId(tasks.data, 'audit_finding', finding.id)}
        canEdit={canEditProject(role)} />
      <p className="text-xs text-muted">The task shows the current and the proposed {field}. Nothing changes on the website until an owner or admin approves the value.</p>
    </div>
  );
}
