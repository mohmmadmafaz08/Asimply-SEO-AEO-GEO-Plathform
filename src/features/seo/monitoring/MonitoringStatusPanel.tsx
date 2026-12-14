import { useState } from 'react';
import { RefreshCw, SlidersHorizontal } from 'lucide-react';
import { Button } from '@/src/components/ui/button';
import { MetaList } from '@/src/components/shared/MetaList';
import { Notice } from '@/src/components/shared/Notice';
import { StatusText } from '@/src/components/shared/Dot';
import type { MonitoringStatus } from '@/src/lib/api/monitoringSchemas';
import { formatDateTime } from '@/src/lib/utils';
import { errorMessage } from '@/src/features/audit/useAudit';
import { formatDay, formatRange } from '../dateRange';
import { GSC_ERROR_TEXT } from '../format';
import { Panel } from '../components/Panel';
import { FREQUENCY_LABELS, OUTCOME_LABELS } from './format';
import { MonitoringSettings } from './MonitoringSettings';
import { useEvaluateMonitoring } from './useMonitoring';

const RUN_LABELS: Record<string, string> = { queued: 'Queued', running: 'Running', succeeded: 'Succeeded', failed: 'Failed' };

function Freshness({ status }: { status: MonitoringStatus }) {
  const { freshness } = status;
  if (freshness.state === 'none') return <StatusText tone="neutral">No final day collected yet</StatusText>;
  return (
    <span className="inline-flex flex-wrap items-center gap-x-2">
      <StatusText tone={freshness.state === 'current' ? 'success' : 'medium'}>{freshness.state === 'current' ? 'Up to date' : 'Delayed'}</StatusText>
      <span className="text-xs text-secondary">
        Final data through {formatDay(freshness.last_final_day!)}
        {freshness.state === 'delayed' && freshness.lag_days !== null && ` (${freshness.lag_days} days behind the expected ${formatDay(freshness.expected_final_day)})`}
      </span>
    </span>
  );
}

function ScheduleFacts({ status }: { status: MonitoringStatus }) {
  const { schedule, settings, connection } = status;
  const latest = schedule.latest_run;
  const scheduleText = !settings.enabled ? 'Off' : !schedule.active ? `${FREQUENCY_LABELS[settings.frequency]} (paused: Search Console is not active)`
    : FREQUENCY_LABELS[settings.frequency];
  return (
    <MetaList label="Synchronization schedule" items={[
      { label: 'Scheduled sync', value: scheduleText },
      { label: 'Last successful sync', value: schedule.last_success_at ? formatDateTime(schedule.last_success_at) : 'Never' },
      ...(schedule.active && schedule.next_due_at ? [{ label: 'Next due', value: `after ${formatDateTime(schedule.next_due_at)}` }] : []),
      ...(latest ? [{ label: 'Latest run', value: `${RUN_LABELS[latest.status] ?? latest.status} · ${latest.trigger === 'scheduled' ? 'scheduled' : 'manual'} · ${formatDateTime(latest.created_at)}` }] : []),
      ...(connection?.last_error_code ? [{ label: 'Last error', value: GSC_ERROR_TEXT[connection.last_error_code] ?? connection.last_error_code }] : []),
    ]} />
  );
}

function EvaluationFacts({ status }: { status: MonitoringStatus }) {
  const evaluation = status.evaluation;
  if (!evaluation) return <p className="text-sm text-secondary">The rules have not run yet. They run after each successful synchronization.</p>;
  return (
    <div className="space-y-2">
      <MetaList label="Latest evaluation" items={[
        { label: 'Evaluated', value: formatDateTime(evaluation.evaluated_at) },
        { label: 'Outcome', value: OUTCOME_LABELS[evaluation.outcome] },
        ...(evaluation.current_start && evaluation.current_end && evaluation.baseline_start && evaluation.baseline_end ? [{
          label: 'Compared', value: `${formatRange(evaluation.current_start, evaluation.current_end)} vs ${formatRange(evaluation.baseline_start, evaluation.baseline_end)}`,
        }] : []),
        ...(evaluation.outcome === 'evaluated' ? [{ label: 'Checked', value: `the site and ${Math.max(0, evaluation.subjects_evaluated - 1)} pages and queries` }] : []),
        { label: 'Rules', value: evaluation.rule_version, mono: true },
      ]} />
      <p className="text-sm text-secondary">{evaluation.detail}</p>
    </div>
  );
}

/** What monitoring watches, how fresh the data is and when it last ran. Editors can re-evaluate and change the settings. */
export function MonitoringStatusPanel({ projectId, status, canEdit, onConnect }: {
  projectId: string; status: MonitoringStatus; canEdit: boolean; onConnect: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const evaluate = useEvaluateMonitoring(projectId);
  const connection = status.connection?.status;
  return (
    <Panel title="Monitoring status" label={<Freshness status={status} />}>
      {connection === 'reauth_required' && (
        // The page header already raises the reconnect alert; this says what it means for monitoring.
        <Notice tone="warning" role="note" title="Scheduled synchronization is paused"
          action={canEdit ? <Button variant="outline" onClick={onConnect}>Reconnect</Button> : undefined}>
          Search Console needs to be reconnected before new data is collected and evaluated. Collected data and alerts are kept.
        </Notice>
      )}
      {(!connection || connection === 'disconnected') && (
        <Notice title="Search Console is not connected">Monitoring needs a connected Search Console property. Alerts already detected stay readable.</Notice>
      )}
      <ScheduleFacts status={status} />
      <EvaluationFacts status={status} />
      {canEdit ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" loading={evaluate.isPending} disabled={status.freshness.state === 'none'} onClick={() => evaluate.mutate()}>
            {!evaluate.isPending && <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />}Re-evaluate now
          </Button>
          <Button variant="ghost" aria-expanded={editing} onClick={() => setEditing(!editing)}>
            <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />Schedule and thresholds
          </Button>
          {evaluate.isSuccess && <span role="status" className="text-xs text-secondary">
            Evaluated: {evaluate.data.monitoring.opened} new, {evaluate.data.monitoring.updated} updated, {evaluate.data.monitoring.cleared} no longer detected.
          </span>}
          {evaluate.isError && <span role="alert" className="text-xs text-critical">{errorMessage(evaluate.error, 'Could not evaluate monitoring.')}</span>}
        </div>
      ) : <p className="text-xs text-secondary">An owner, admin or editor can change the schedule and thresholds.</p>}
      {editing && canEdit && <MonitoringSettings projectId={projectId} status={status} onDone={() => setEditing(false)} />}
    </Panel>
  );
}
