import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ConfirmDialog } from '@/src/components/shared/ConfirmDialog';
import { Notice } from '@/src/components/shared/Notice';
import { Button } from '@/src/components/ui/button';
import type { SeoTask, TaskExecution, TaskWarning } from '@/src/lib/api/aiSchemas';
import type { OrganizationRole } from '@/src/lib/api/workspaceDataApi';
import { formatDateTime } from '@/src/lib/utils';
import { errorMessage } from '@/src/features/audit/useAudit';
import { DetailSection, PageUrl } from '@/src/features/audit/components/primitives';
import { canEditProject } from '@/src/features/workspace/ProjectWorkspace';
import { projectPath } from '@/src/features/workspace/sections';
import type { WpView } from '@/src/features/wordpress/connectionModel';
import { useProposeValue, useTaskCommand, useTaskPreview } from '@/src/features/wordpress/useWordpress';
import { Fact } from '../components/RecommendationCard';
import {
  ACTION_LABELS, BUSY_STATES, type ExecutionAction, executionActions, type ExecutionTone, executionView, missingControlReason, valueProblems,
  VERIFIED_MEANING,
} from './executionState';
import { sourceLink } from './taskLinks';
import { SOURCE_LABELS } from './taskStatus';
import { TaskTimeline } from './TaskTimeline';
import { ValueComparison } from './ValueComparison';

export type ExecutableTaskData = SeoTask & { execution: TaskExecution };

const NOTICE_TONE: Record<ExecutionTone, 'neutral' | 'info' | 'critical' | 'success'> = {
  neutral: 'neutral', active: 'info', done: 'neutral', verified: 'success', closed: 'neutral', problem: 'critical',
};
const LABELS: Record<ExecutionAction, string> = {
  propose: 'Save proposed value', approve: 'Approve this value', reject: 'Reject', apply: 'Apply to WordPress', verify: 'Check again', rollback: 'Roll back',
};

function dedupe(warnings: TaskWarning[]): TaskWarning[] {
  const byKey = new Map(warnings.map((warning) => [`${warning.code}:${warning.message}`, warning]));
  return [...byKey.values()];
}

/** The task panel of an executable (WordPress) task: preview, approval, apply, verification and history. */
export function ExecutableTask({ projectId, task, role, wp }: { projectId: string; task: ExecutableTaskData; role: OrganizationRole; wp: WpView | null }) {
  const execution = task.execution;
  const connected = wp?.kind === 'connected';
  const closed = execution.state === 'rejected' || execution.state === 'rolled_back';
  const previewEnabled = canEditProject(role) && connected && !closed;
  const preview = useTaskPreview(projectId, task.id, execution.revision, previewEnabled);
  const propose = useProposeValue(projectId);
  const command = useTaskCommand(projectId);
  const [draft, setDraft] = useState(execution.proposed_value ?? '');
  const [proposeWarnings, setProposeWarnings] = useState<TaskWarning[]>([]);
  const [confirmRollback, setConfirmRollback] = useState(false);
  const view = executionView(execution);
  const actions = executionActions(execution, role, connected);
  const live = preview.data?.current ?? null;
  const proposedBefore = execution.revision > 0 || execution.proposed_value !== null;
  const current = live ? live.value : previewEnabled ? undefined : proposedBefore ? execution.before_value : undefined;
  const dirty = draft.trim() !== (execution.proposed_value ?? '').trim();
  const problems = actions.includes('propose') && dirty ? valueProblems(execution.field, draft, live ? live.value : execution.before_value) : [];
  const warnings = dedupe([...execution.warnings, ...(preview.data?.warnings ?? []), ...proposeWarnings]);
  const wpObject = execution.wp_object ?? preview.data?.wp_object ?? null;
  const source = sourceLink(projectId, task);
  const reason = missingControlReason(execution, role, connected);
  const error = propose.error ?? command.error;
  const pending = propose.isPending || command.isPending;
  const run = (name: Exclude<ExecutionAction, 'propose'>) => command.mutate({ taskId: task.id, command: name,
    // The rollback confirmation closes on any answer, so a refusal (shown in the panel) is never hidden behind it.
    revision: name === 'approve' || name === 'apply' ? execution.revision : undefined }, { onSettled: () => setConfirmRollback(false) });

  const currentNote = previewEnabled
    ? preview.isPending ? 'Reading the current value from WordPress…'
      : preview.isError ? <span className="text-critical">{errorMessage(preview.error, 'Could not read the current value from WordPress.')}{' '}
        <button type="button" className="rounded-sm font-medium text-accent hover:underline" onClick={() => void preview.refetch()}>Read again</button></span>
      : live ? `Read from WordPress ${formatDateTime(live.read_at)}` : preview.data?.unsupported_reason ?? 'WordPress did not return the current value.'
    : current !== undefined ? 'Value in WordPress when the proposal was made (not re-read).' : 'Not read: WordPress is not connected, or your role cannot read it.';

  return (
    <div className="space-y-8">
      <Notice tone={NOTICE_TONE[view.tone]} role="status" title={view.label}>
        <span className="block break-words">{view.detail}{execution.state === 'failed' && execution.failure_code ? ` (${execution.failure_code})` : ''}</span>
        {BUSY_STATES.has(execution.state) && <span className="block text-xs">This panel updates every few seconds.</span>}
      </Notice>
      {!connected && !closed && (
        <Notice title={wp ? `WordPress: ${wp.label}` : 'WordPress status unknown'}
          action={wp && (wp.kind === 'not_connected' || wp.kind === 'reauth')
            ? <Button asChild size="sm" variant="outline"><Link to={projectPath(projectId, 'settings', 'integrations')}>Connect WordPress</Link></Button> : undefined}>
          Asimply cannot read or change this value until WordPress is connected. You can change it yourself and mark the task done in the list.
        </Notice>
      )}
      {(execution.state === 'applied_not_verified' || execution.state === 'verified') && execution.failure_code && (
        <Notice tone="critical" role="status" title={execution.failure_code === 'WP_ROLLBACK_REFUSED' ? 'Rollback refused' : 'Last operation failed'}>
          <span className="block break-words">{execution.failure_message ?? 'The last operation was not applied.'} The change Asimply applied is still in place.</span>
        </Notice>
      )}
      {execution.state === 'conflict' && (
        <DetailSection title="What changed">
          <dl className="space-y-2">
            <Fact label="When the task was prepared">{execution.before_value || 'Not set'}</Fact>
            <Fact label="On the website now">{live ? live.value || 'Not set' : execution.last_observed_value ?? 'Not read'}</Fact>
          </dl>
          <p className="text-xs text-secondary">Propose the value again to start from what the site shows now, or reject the task.</p>
        </DetailSection>
      )}
      <DetailSection title="Change">
        <dl className="space-y-2">
          <Fact label="Action">{task.action_type ? ACTION_LABELS[task.action_type] : 'Change'}</Fact>
          <Fact label="Page">
            {task.page_display ? <PageUrl url={task.page_display} /> : 'Not resolved'}
            {wpObject && <span className="block text-xs text-secondary">WordPress {wpObject.type} #{wpObject.id}</span>}
          </Fact>
          <Fact label="Source">
            {SOURCE_LABELS[task.source]}
            {source && <Link to={source.href} className="block text-xs text-accent hover:underline">{source.text}</Link>}
          </Fact>
          {task.expected_outcome && <Fact label="Expected outcome">{task.expected_outcome}</Fact>}
        </dl>
      </DetailSection>
      <DetailSection title="Current and proposed value">
        <ValueComparison field={execution.field} pageUrl={task.page_display ?? ''} current={current} currentNote={currentNote} proposed={draft}
          editable={actions.includes('propose')} onChange={setDraft} problems={problems} warnings={warnings} inputId={`proposed-${task.id}`} />
        <div className="flex flex-wrap items-center gap-2">
          {actions.includes('propose') && (
            <Button size="sm" variant="outline" loading={propose.isPending} disabled={!dirty || problems.length > 0 || command.isPending}
              onClick={() => propose.mutate({ taskId: task.id, proposed: draft }, { onSuccess: (result) => {
                setProposeWarnings(result.warnings);
                setDraft(result.task.execution?.proposed_value ?? draft);
              } })}>{LABELS.propose}</Button>
          )}
          {actions.filter((action) => action !== 'propose').map((action) => (
            <Button key={action} size="sm" variant={action === 'approve' || action === 'apply' ? 'default' : action === 'reject' ? 'ghost' : 'outline'}
              loading={command.isPending && command.variables?.command === action} disabled={pending || (action === 'approve' && dirty)}
              onClick={() => (action === 'rollback' ? setConfirmRollback(true) : run(action))}>
              {action === 'apply' && execution.state === 'failed' ? 'Try again' : LABELS[action]}
            </Button>
          ))}
        </div>
        {actions.includes('approve') && dirty && <p className="text-xs text-secondary">Save the new value first: an approval applies to the saved value only.</p>}
        {reason && <p className="text-xs text-muted">{reason}</p>}
        {error && <p role="alert" className="break-words text-sm text-critical">{errorMessage(error, 'The task could not be changed.')}</p>}
      </DetailSection>
      <DetailSection title="Approval">
        <p className="text-sm text-secondary">
          {execution.approved_at
            ? `Approved by ${execution.approved_by ?? 'an approver'} on ${formatDateTime(execution.approved_at)} for revision ${execution.approved_revision ?? '—'}.`
            : 'Not approved yet.'}
          {' '}An approval applies to one saved value only (now revision {execution.revision}); changing the value clears it.
        </p>
      </DetailSection>
      <DetailSection title="Verification">
        <dl className="space-y-2">
          <Fact label="Applied">{formatDateTime(execution.applied_at)}</Fact>
          <Fact label="Verified">{formatDateTime(execution.verified_at)}</Fact>
          <Fact label="Last check">{execution.last_check_at ? `${formatDateTime(execution.last_check_at)} (${execution.verify_attempts} ${execution.verify_attempts === 1 ? 'check' : 'checks'})` : '—'}</Fact>
          {execution.next_check_at && <Fact label="Next automatic check">{formatDateTime(execution.next_check_at)}</Fact>}
          {execution.last_observed_value !== null && <Fact label="Live page showed">{execution.last_observed_value || 'Not set'}</Fact>}
        </dl>
        <p className="text-xs text-secondary">{VERIFIED_MEANING}</p>
      </DetailSection>
      <DetailSection title="Activity">
        <TaskTimeline projectId={projectId} taskId={task.id} />
      </DetailSection>
      <ConfirmDialog open={confirmRollback} onOpenChange={setConfirmRollback} destructive confirmLabel="Roll back" loading={command.isPending}
        title="Roll back this change?"
        description="Asimply writes the previous value back to WordPress, only if nobody has edited the field since. A later edit is never overwritten."
        details={execution.before_value ?? 'Previous value: not set'} onConfirm={() => run('rollback')} />
    </div>
  );
}
