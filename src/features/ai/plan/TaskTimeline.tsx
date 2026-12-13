import { Fragment } from 'react';
import { formatDateTime } from '@/src/lib/utils';
import { errorMessage } from '@/src/features/audit/useAudit';
import { InlineError, InlineLoading } from '@/src/features/audit/components/states';
import { useTaskEvents } from '../useAi';
import { useAppSession } from '@/src/lib/session';
import { actorLabel, eventDetails, eventLabel } from './taskEvents';

/** The append-only history of a task, newest last, with the masked details the server recorded for each event. */
export function TaskTimeline({ projectId, taskId }: { projectId: string; taskId: string }) {
  const events = useTaskEvents(projectId, taskId);
  const { user } = useAppSession();
  if (events.isPending) return <InlineLoading label="Loading task activity" />;
  if (events.isError) return <InlineError message={errorMessage(events.error, 'Could not load the task history.')} onRetry={() => void events.refetch()} />;
  if (events.data.length === 0) return <p className="text-sm text-secondary">No activity has been recorded yet.</p>;
  return (
    <ol className="divide-y divide-line border-y border-line" aria-label="Task activity">
      {events.data.map((event) => {
        const details = eventDetails(event.details);
        return (
          <li key={event.id} className="space-y-1 py-2">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
              <span className="text-sm font-medium text-primary">{eventLabel(event)}</span>
              <span className="text-xs tabular-nums text-muted">{formatDateTime(event.created_at)} · {actorLabel(event.actor, user?.id ?? null)}</span>
            </div>
            {details.length > 0 && (
              <dl className="grid gap-x-3 gap-y-0.5 text-xs sm:grid-cols-[150px_minmax(0,1fr)]">
                {details.map((detail) => (
                  <Fragment key={detail.key}>
                    <dt className="text-muted">{detail.label}</dt>
                    <dd className="min-w-0 break-words font-mono text-secondary">{detail.value}</dd>
                  </Fragment>
                ))}
              </dl>
            )}
          </li>
        );
      })}
    </ol>
  );
}
