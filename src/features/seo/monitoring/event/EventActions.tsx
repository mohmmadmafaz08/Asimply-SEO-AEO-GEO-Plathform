import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '@/src/components/ui/button';
import { Textarea } from '@/src/components/ui/textarea';
import { EVENT_STATUSES, type EventDetail, type EventHistoryEntry, type EventStatus } from '@/src/lib/api/monitoringSchemas';
import { formatDateTime } from '@/src/lib/utils';
import { errorMessage } from '@/src/features/audit/useAudit';
import { DetailSection } from '@/src/features/audit/components/primitives';
import { projectPath } from '@/src/features/workspace/sections';
import { Segmented } from '../../components/primitives';
import { STATUS_LABELS } from '../format';
import { useCreateEventTask, useSetEventStatus } from '../useMonitoring';

const ACTOR = { asimply: 'Asimply', you: 'You', member: 'A team member' } as const;
const taskHref = (projectId: string, taskId: string) => `${projectPath(projectId, 'action-plan')}?task=${taskId}`;

function historyText(entry: EventHistoryEntry): string {
  switch (entry.kind) {
    case 'detected': return 'Detected by the monitoring rules';
    case 'redetected': return 'Detected again after it had cleared';
    case 'cleared': return 'No longer detected: the latest complete weeks do not meet the rule';
    case 'task_created': return 'Investigation task created';
    case 'status': return `Status ${entry.from_status ? `${STATUS_LABELS[entry.from_status as EventStatus] ?? entry.from_status} → ` : ''}${STATUS_LABELS[entry.to_status as EventStatus] ?? entry.to_status}`;
  }
}

function StatusControl({ projectId, event }: { projectId: string; event: EventDetail['event'] }) {
  const [next, setNext] = useState<EventStatus>(event.status);
  const [note, setNote] = useState('');
  const save = useSetEventStatus(projectId);
  return (
    <div className="space-y-2">
      <Segmented label="Alert status" value={next} onChange={setNext} options={EVENT_STATUSES.map((id) => ({ id, label: STATUS_LABELS[id] }))} />
      <Textarea value={note} maxLength={500} rows={2} onChange={(change) => setNote(change.target.value)} aria-label="Note for the status change (optional)"
        placeholder="Optional note saved with the new status: what was checked, what was decided" />
      <div className="flex flex-wrap items-center gap-2">
        {/* A note is recorded with a status change (the server ignores a request that changes nothing). */}
        <Button size="sm" loading={save.isPending} disabled={next === event.status}
          onClick={() => save.mutate({ eventId: event.id, status: next, note }, { onSuccess: () => setNote('') })}>Save status</Button>
        {save.error && <span role="alert" className="text-xs text-critical">{errorMessage(save.error, 'Could not change the alert status.')}</span>}
      </div>
    </div>
  );
}

/** Track the alert (status with notes), turn it into an Action Plan task, and see everything that happened to it. */
export function EventActions({ projectId, detail, canEdit }: { projectId: string; detail: EventDetail; canEdit: boolean }) {
  const create = useCreateEventTask(projectId);
  const { event, history } = detail;
  const linked = [...history].reverse().find((entry) => entry.kind === 'task_created' && entry.task_id)?.task_id ?? create.data?.id ?? null;
  return (
    <>
      <DetailSection title="Track this alert">
        {canEdit ? <StatusControl key={event.status} projectId={projectId} event={event} />
          : <p className="text-sm text-secondary">An owner, admin or editor can change the status.</p>}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          {linked ? (
            <Button asChild size="sm" variant="outline"><Link to={taskHref(projectId, linked)}>Open the investigation task</Link></Button>
          ) : canEdit ? (
            <Button size="sm" variant="outline" loading={create.isPending} onClick={() => create.mutate(event.id)}>Create investigation task</Button>
          ) : null}
          {create.error && <span role="alert" className="text-xs text-critical">{errorMessage(create.error, 'Could not create the task.')}</span>}
        </div>
        <p className="text-xs text-muted">The task lists the investigation steps. It is a manual task: nothing on the website is changed automatically.</p>
      </DetailSection>
      <DetailSection title="History">
        <ol className="space-y-2 border-l border-line pl-4 text-xs">
          {history.map((entry) => (
            <li key={entry.id} className="space-y-0.5">
              <p className="text-primary">{historyText(entry)}</p>
              <p className="text-muted">{ACTOR[entry.actor]} · {formatDateTime(entry.created_at)}
                {entry.task_id && <> · <Link to={taskHref(projectId, entry.task_id)} className="text-accent hover:underline">task</Link></>}</p>
              {entry.note && <p className="whitespace-pre-wrap break-words text-secondary">{entry.note}</p>}
            </li>
          ))}
        </ol>
      </DetailSection>
    </>
  );
}
