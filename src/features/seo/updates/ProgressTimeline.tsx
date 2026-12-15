import { Link } from 'react-router-dom';
import { StatusText } from '@/src/components/shared/Dot';
import type { UpdateDetail } from '@/src/lib/api/updatesSchemas';
import { formatDateTime } from '@/src/lib/utils';
import { errorMessage } from '@/src/features/audit/useAudit';
import { auditPath } from '@/src/features/audit/auditParams';
import { InlineError, InlineLoading } from '@/src/features/audit/components/states';
import { DetailSection } from '@/src/features/audit/components/primitives';
import { useTasks } from '@/src/features/ai/useAi';
import { statusView } from '@/src/features/ai/plan/taskStatus';
import { projectPath } from '@/src/features/workspace/sections';
import type { SeoView } from '../view';
import { formatDay, formatRange } from '../dateRange';
import { changeLabel } from './format';
import { planCounts, taskEntries, type TimelineEntry } from './recoveryTasks';

/**
 * Two separate questions: was the recommended work done (Action Plan status; "verified" only after Asimply re-read the
 * live page), and how does search performance compare now (equal windows of final data). Neither answers the other, and
 * nothing here calls a site "recovered".
 */
export function ProgressTimeline({ view, detail }: { view: SeoView; detail: UpdateDetail }) {
  const tasks = useTasks(view.projectId);
  const u = detail.update;
  const progress = detail.assessment?.result.progress ?? null;
  const own = (tasks.data ?? []).filter((task) => task.source === 'algorithm_update' && task.source_ref?.startsWith(`${u.id}:`));
  const since = detail.assessment?.baseline_start ?? u.start_date;
  const counts = planCounts(detail.assessment?.result.recovery?.items ?? [], detail.recovery, own);
  const entries: TimelineEntry[] = [
    { at: u.started_at, text: `${u.title} began (Google)` },
    ...(u.ended_at ? [{ at: u.ended_at, text: 'Rollout completed (Google)' }] : []),
    ...detail.audits.filter((run) => run.finished_at).map((run) => ({ at: run.finished_at!, text: `Website Audit ${run.status} (${run.findings_count ?? 0} finding${run.findings_count === 1 ? '' : 's'})`,
      href: auditPath(view.projectId, 'overview', { runId: run.id }) })),
    ...detail.alerts.map((alert) => ({ at: alert.first_detected_at, text: `Change detected by monitoring: ${alert.metric} ${alert.direction} (${alert.scope}${alert.page ? `, ${alert.page}` : alert.query ? `, “${alert.query}”` : ''})`,
      href: view.href('monitoring', { event: alert.id }) })),
    ...taskEntries(tasks.data ?? [], u.id, since),
    ...(detail.assessment ? [{ at: detail.assessment.assessed_at, text: `Assessed (${detail.assessment.engine_version})` }] : []),
  ].sort((a, b) => a.at.localeCompare(b.at));

  return (
    <div className="space-y-8">
      <DetailSection title="Implementation">
        <p className="text-xs text-muted">Work status from the Action Plan. Done is not the same as effective.</p>
        {!tasks.isPending && !tasks.isError && <p className="text-sm text-primary">{counts}</p>}
        {tasks.isPending ? <InlineLoading label="Loading tasks" />
          : tasks.isError ? <InlineError message={errorMessage(tasks.error, 'Could not load the Action Plan.')} onRetry={() => void tasks.refetch()} />
          : own.length === 0 ? <p className="text-sm text-secondary">No recommendation of this update is in the Action Plan yet.</p>
          : (
            <ul className="divide-y divide-line rounded-lg border border-line">
              {own.map((task) => {
                const state = statusView(task);
                return (
                  <li key={task.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 text-sm">
                    <span className="min-w-0 flex-1 break-words text-primary">{task.title}</span>
                    <StatusText tone={state.tone === 'verified' ? 'success' : state.tone === 'closed' ? 'neutral' : state.tone === 'done' ? 'low' : 'accent'}>{state.label}</StatusText>
                  </li>
                );
              })}
            </ul>
          )}
        {own.length > 0 && <Link className="text-sm font-medium text-accent hover:underline" to={projectPath(view.projectId, 'action-plan')}>Open the Action Plan</Link>}
      </DetailSection>
      <DetailSection title="Search performance now">
        {progress?.comparison?.clicks ? (
          <p className="text-sm text-primary">
            Latest {progress.days} final days ({formatRange(progress.window.start, progress.window.end)}) against the pre-update baseline:
            clicks {changeLabel('clicks', progress.comparison.clicks)}, impressions {changeLabel('impressions', progress.comparison.impressions)}.
          </p>
        ) : (
          <p className="text-sm text-secondary">
            No comparison yet: it needs {detail.assessment?.window_days ?? 28} final days after the post-update window
            {detail.assessment?.post_end ? ` (after ${formatDay(detail.assessment.post_end)})` : ''}.
          </p>
        )}
        <p className="text-xs text-muted">{progress?.note ?? 'Compared over equal windows of final data; single days are never used.'}</p>
      </DetailSection>
      <DetailSection title="Timeline">
        <ol className="space-y-2 border-l border-line pl-4 text-sm">
          {entries.map((entry, index) => (
            <li key={`${entry.at}-${index}`} className="space-y-0.5">
              <p className="text-xs text-muted">{formatDateTime(entry.at)}</p>
              {entry.href ? <Link className="text-accent hover:underline" to={entry.href}>{entry.text}</Link> : <p className="text-primary">{entry.text}</p>}
            </li>
          ))}
        </ol>
      </DetailSection>
    </div>
  );
}
