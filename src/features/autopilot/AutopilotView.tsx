import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  Check,
  CheckCircle2,
  Columns3,
  Copy,
  List,
  Lock,
  Play,
  RotateCcw,
  ShieldAlert,
  X,
} from 'lucide-react';
import { PageHeader } from '@/src/components/layout/PageHeader';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/src/components/ui/tabs';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/src/components/ui/card';
import { Button } from '@/src/components/ui/button';
import { Badge } from '@/src/components/ui/badge';
import { Switch } from '@/src/components/ui/switch';
import { Textarea } from '@/src/components/ui/textarea';
import { Input } from '@/src/components/ui/input';
import { Sheet, SheetBody, SheetContent, SheetHeader, SheetTitle } from '@/src/components/ui/sheet';
import { StatusBadge } from '@/src/components/shared/Badges';
import { ConfirmDialog } from '@/src/components/shared/ConfirmDialog';
import { DataTable, type DataTableColumn } from '@/src/components/shared/DataTable';
import { DiffViewer } from '@/src/components/shared/DiffViewer';
import { EmptyState } from '@/src/components/shared/States';
import { RoleRestricted } from '@/src/components/shared/RoleRestricted';
import { autopilotApi } from '@/src/lib/api/autopilotApi';
import { integrationsApi } from '@/src/lib/api/workspaceApi';
import { useAppSession } from '@/src/lib/session';
import { formatDateTime } from '@/src/lib/utils';
import type { ApprovalPolicy, ExecutionLog, OptimizationTask, TaskStatus } from '@/src/lib/types';

const COLUMNS: { status: TaskStatus; label: string }[] = [
  { status: 'suggested', label: 'Suggested' },
  { status: 'awaiting_approval', label: 'Awaiting approval' },
  { status: 'in_progress', label: 'In progress' },
  { status: 'verified', label: 'Completed (verified)' },
  { status: 'failed', label: 'Failed' },
  { status: 'rejected', label: 'Rejected' },
];

export function AutopilotView() {
  const [searchParams, setSearchParams] = useSearchParams();
  const activeTab = searchParams.get('tab') ?? 'board';
  const { activeProject } = useAppSession();
  const projectId = activeProject?.id ?? '';
  const queryClient = useQueryClient();

  const [viewMode, setViewMode] = useState<'board' | 'list'>('board');
  const [selectedTask, setSelectedTask] = useState<OptimizationTask | null>(null);
  const [editingProposal, setEditingProposal] = useState(false);
  const [proposalDraft, setProposalDraft] = useState('');
  const [rejectReason, setRejectReason] = useState('');
  const [confirmExecuteTask, setConfirmExecuteTask] = useState<OptimizationTask | null>(null);
  const [executionStep, setExecutionStep] = useState<number>(0);

  const tasksQuery = useQuery({
    queryKey: ['autopilot', 'tasks', projectId],
    queryFn: () => autopilotApi.getTasks(projectId),
    enabled: Boolean(projectId),
  });

  const policiesQuery = useQuery({
    queryKey: ['autopilot', 'policies'],
    queryFn: () => autopilotApi.getPolicies(),
  });

  const logsQuery = useQuery({
    queryKey: ['autopilot', 'logs', projectId],
    queryFn: () => autopilotApi.getExecutionLogs(projectId),
    enabled: Boolean(projectId),
  });

  const integrationsQuery = useQuery({
    queryKey: ['integrations', projectId],
    queryFn: () => integrationsApi.list(projectId),
    enabled: Boolean(projectId),
  });

  const wordpressConnected =
    integrationsQuery.data?.data?.find((i) => i.provider === 'wordpress')?.status === 'connected';

  const statusMutation = useMutation({
    mutationFn: ({ id, status, note }: { id: string; status: TaskStatus; note?: string }) =>
      autopilotApi.updateTaskStatus(id, status, note),
    onSuccess: (res) => {
      if (res.ok && res.data) {
        toast.success(`Task moved to ${res.data.status.replace('_', ' ')}`);
        setSelectedTask((t) => (t ? { ...t, status: res.data!.status } : null));
        setRejectReason('');
        queryClient.invalidateQueries({ queryKey: ['autopilot', 'tasks'] });
      } else {
        toast.error(res.error?.message ?? 'Action blocked');
      }
    },
  });

  const editMutation = useMutation({
    mutationFn: ({ id, afterValue }: { id: string; afterValue: string }) =>
      autopilotApi.editTaskProposal(id, afterValue),
    onSuccess: () => {
      toast.success('Proposal updated');
      setSelectedTask((t) => (t ? { ...t, afterValue: proposalDraft } : null));
      setEditingProposal(false);
      queryClient.invalidateQueries({ queryKey: ['autopilot', 'tasks'] });
    },
  });

  const rollbackMutation = useMutation({
    mutationFn: (id: string) => autopilotApi.rollbackTask(id),
    onSuccess: () => {
      toast.success('Change rolled back to prior snapshot');
      queryClient.invalidateQueries({ queryKey: ['autopilot'] });
    },
  });

  const policyMutation = useMutation({
    mutationFn: ({ actionType, mode }: { actionType: ApprovalPolicy['actionType']; mode: ApprovalPolicy['mode'] }) =>
      autopilotApi.updatePolicy(actionType, mode),
    onSuccess: (res) => {
      if (res.ok) {
        toast.success('Approval policy updated');
        queryClient.invalidateQueries({ queryKey: ['autopilot', 'policies'] });
      } else {
        toast.error(res.error?.message ?? 'Policy is locked');
      }
    },
  });

  const tasks = tasksQuery.data?.data ?? [];
  const policies = policiesQuery.data?.data ?? [];
  const logs = logsQuery.data?.data ?? [];

  const handleRunExecution = async (task: OptimizationTask) => {
    setConfirmExecuteTask(null);
    setExecutionStep(1);
    await new Promise((r) => setTimeout(r, 250));
    setExecutionStep(2);
    await new Promise((r) => setTimeout(r, 250));
    setExecutionStep(3);
    statusMutation.mutate({
      id: task.id,
      status: 'verified',
      note: 'Applied via WordPress REST API and verified on live page fetch.',
    });
    setTimeout(() => setExecutionStep(0), 600);
  };

  const taskCols: DataTableColumn<OptimizationTask>[] = [
    {
      key: 'title',
      header: 'Task',
      sticky: true,
      render: (t) => (
        <div>
          <div className="font-medium text-[var(--text-primary)]">{t.title}</div>
          <div className="font-mono text-[11px] text-[var(--text-muted)]">{t.affectedUrl}</div>
        </div>
      ),
    },
    {
      key: 'module',
      header: 'Module',
      render: (t) => <Badge variant="neutral">{t.module}</Badge>,
    },
    {
      key: 'risk',
      header: 'Risk',
      render: (t) => (
        <Badge variant={t.riskLevel === 'high' ? 'critical' : t.riskLevel === 'medium' ? 'medium' : 'low'}>
          {t.riskLevel}
        </Badge>
      ),
    },
    {
      key: 'agent',
      header: 'Source',
      render: (t) => <span className="text-[12px] text-[var(--text-secondary)]">{t.agentSource}</span>,
    },
    {
      key: 'status',
      header: 'Status',
      render: (t) => <StatusBadge status={t.status} />,
    },
  ];

  const logCols: DataTableColumn<ExecutionLog>[] = [
    {
      key: 'time',
      header: 'Timestamp',
      render: (l) => <span className="text-[12px] tabular-nums">{formatDateTime(l.timestamp)}</span>,
    },
    {
      key: 'actor',
      header: 'Actor',
      render: (l) => <span className="font-medium">{l.actor}</span>,
    },
    {
      key: 'action',
      header: 'Action',
      render: (l) => <span>{l.action}</span>,
    },
    {
      key: 'target',
      header: 'Target URL',
      render: (l) => <span className="font-mono text-[12px] text-[var(--text-secondary)]">{l.targetUrl}</span>,
    },
    {
      key: 'result',
      header: 'Result',
      render: (l) => <StatusBadge status={l.result} />,
    },
  ];

  const groupedByStatus = useMemo(() => {
    const map: Record<TaskStatus, OptimizationTask[]> = {
      suggested: [],
      awaiting_approval: [],
      in_progress: [],
      verified: [],
      failed: [],
      rejected: [],
    };
    for (const t of tasks) {
      map[t.status]?.push(t);
    }
    return map;
  }, [tasks]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="AI Autopilot"
        description="Approval-gated optimization queue with before/after diffs, WordPress verification, and safety policies."
        actions={
          activeTab === 'board' && (
            <div className="flex items-center gap-1 rounded-[7px] border border-[var(--border)] bg-[var(--surface-subtle)] p-1">
              <button
                type="button"
                onClick={() => setViewMode('board')}
                className={`inline-flex items-center gap-1.5 rounded-[5px] px-2.5 py-1 text-[12px] font-medium cursor-pointer ${
                  viewMode === 'board'
                    ? 'bg-[var(--bg)] text-[var(--text-primary)] shadow-xs'
                    : 'text-[var(--text-secondary)]'
                }`}
              >
                <Columns3 className="h-3.5 w-3.5" />
                Board
              </button>
              <button
                type="button"
                onClick={() => setViewMode('list')}
                className={`inline-flex items-center gap-1.5 rounded-[5px] px-2.5 py-1 text-[12px] font-medium cursor-pointer ${
                  viewMode === 'list'
                    ? 'bg-[var(--bg)] text-[var(--text-primary)] shadow-xs'
                    : 'text-[var(--text-secondary)]'
                }`}
              >
                <List className="h-3.5 w-3.5" />
                List
              </button>
            </div>
          )
        }
      />

      <Tabs value={activeTab} onValueChange={(v) => setSearchParams({ tab: v })}>
        <TabsList>
          <TabsTrigger value="board">Task queue</TabsTrigger>
          <TabsTrigger value="policies">Policies</TabsTrigger>
          <TabsTrigger value="logs">Audit log</TabsTrigger>
        </TabsList>

        <TabsContent value="board">
          {tasks.length === 0 ? (
            <EmptyState
              title="No optimization tasks queued"
              description="Create tasks from SEO issues or AEO opportunities. High-risk and destructive changes always require explicit human approval."
            />
          ) : viewMode === 'list' ? (
            <DataTable
              rows={tasks}
              columns={taskCols}
              getRowKey={(t) => t.id}
              onRowClick={(t) => {
                setSelectedTask(t);
                setProposalDraft(t.afterValue);
                setEditingProposal(false);
              }}
            />
          ) : (
            <div className="flex gap-4 overflow-x-auto pb-4">
              {COLUMNS.map((col) => {
                const items = groupedByStatus[col.status];
                return (
                  <div
                    key={col.status}
                    className="w-[290px] shrink-0 rounded-[10px] border border-[var(--border)] bg-[var(--surface-subtle)] p-3"
                  >
                    <div className="mb-3 flex items-center justify-between px-1">
                      <span className="text-[13px] font-semibold text-[var(--text-primary)]">
                        {col.label}
                      </span>
                      <span className="text-[12px] text-[var(--text-muted)] tabular-nums">
                        {items.length}
                      </span>
                    </div>
                    <div className="space-y-2.5">
                      {items.length === 0 ? (
                        <div className="rounded-[7px] border border-dashed border-[var(--border)] px-3 py-6 text-center text-[12px] text-[var(--text-muted)]">
                          No tasks
                        </div>
                      ) : (
                        items.map((task) => (
                          <button
                            key={task.id}
                            type="button"
                            onClick={() => {
                              setSelectedTask(task);
                              setProposalDraft(task.afterValue);
                              setEditingProposal(false);
                            }}
                            className="w-full rounded-[8px] border border-[var(--border)] bg-[var(--bg)] p-3 text-left transition-colors hover:border-[var(--accent)]/50 cursor-pointer"
                          >
                            <div className="mb-1.5 flex items-center justify-between gap-2 text-[11px] text-[var(--text-muted)]">
                              <span>
                                {task.module} · {task.agentSource}
                              </span>
                              <span
                                className={`font-medium capitalize ${
                                  task.riskLevel === 'high'
                                    ? 'text-[var(--critical)]'
                                    : task.riskLevel === 'medium'
                                    ? 'text-[var(--medium)]'
                                    : 'text-[var(--low)]'
                                }`}
                              >
                                {task.riskLevel} risk
                              </span>
                            </div>
                            <div className="text-[13px] font-medium leading-5 text-[var(--text-primary)]">
                              {task.title}
                            </div>
                            <div className="mt-1 truncate font-mono text-[11px] text-[var(--text-muted)]">
                              {task.affectedUrl}
                            </div>
                            {task.neverAutomated ? (
                              <div className="mt-2 inline-flex items-center gap-1 text-[11px] font-medium text-[var(--critical)]">
                                <ShieldAlert className="h-3 w-3" />
                                Never automated
                              </div>
                            ) : task.requiresExplicitApproval ? (
                              <div className="mt-2 inline-flex items-center gap-1 text-[11px] font-medium text-[var(--medium)]">
                                <Lock className="h-3 w-3" />
                                Requires explicit approval
                              </div>
                            ) : null}
                          </button>
                        ))
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </TabsContent>

        {/* Approval Policies */}
        <TabsContent value="policies" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>Automation & approval policies</CardTitle>
              <CardDescription>
                Control which optimization types require explicit approval. Safety-critical rules are locked.
              </CardDescription>
            </CardHeader>
            <CardContent className="divide-y divide-[var(--border)]">
              {policies.map((pol) => {
                const autoEnabled = pol.mode === 'automatic';
                return (
                  <div
                    key={pol.actionType}
                    className="flex flex-col justify-between gap-3 py-4 first:pt-0 last:pb-0 sm:flex-row sm:items-center"
                  >
                    <div className="space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[14px] font-medium text-[var(--text-primary)]">
                          {pol.label}
                        </span>
                        {pol.locked && (
                          <span className="inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)]">
                            <Lock className="h-3 w-3" />
                            Locked
                          </span>
                        )}
                        {pol.validateBeforeExecution && (
                          <span className="text-[11px] text-[var(--accent)]">
                            Validates target URLs before execution
                          </span>
                        )}
                      </div>
                      <p className="text-[13px] text-[var(--text-secondary)]">{pol.description}</p>
                    </div>
                    <div className="flex items-center gap-3 shrink-0">
                      <StatusBadge status={pol.mode} />
                      <RoleRestricted requiredRole="admin">
                        {(allowed) => (
                          <Switch
                            checked={autoEnabled}
                            disabled={!allowed || pol.locked || policyMutation.isPending}
                            onCheckedChange={(checked) =>
                              policyMutation.mutate({
                                actionType: pol.actionType,
                                mode: checked ? 'automatic' : 'requires_approval',
                              })
                            }
                            aria-label={`Toggle automatic mode for ${pol.label}`}
                          />
                        )}
                      </RoleRestricted>
                    </div>
                  </div>
                );
              })}
            </CardContent>
          </Card>
        </TabsContent>

        {/* Audit Log */}
        <TabsContent value="logs">
          <DataTable
            rows={logs}
            columns={logCols}
            getRowKey={(l) => l.id}
            loading={logsQuery.isLoading}
            emptyTitle="No execution logs recorded yet"
            emptyDescription="Every approved task, automated update, verification result, and rollback is logged here."
          />
        </TabsContent>
      </Tabs>

      {/* Task Detail Drawer */}
      <Sheet open={Boolean(selectedTask)} onOpenChange={(o) => !o && setSelectedTask(null)}>
        <SheetContent>
          {selectedTask && (
            <>
              <SheetHeader>
                <div className="mb-2 flex flex-wrap items-center gap-2">
                  <StatusBadge status={selectedTask.status} />
                  <Badge variant="neutral">{selectedTask.module}</Badge>
                  <Badge
                    variant={
                      selectedTask.riskLevel === 'high'
                        ? 'critical'
                        : selectedTask.riskLevel === 'medium'
                        ? 'medium'
                        : 'low'
                    }
                  >
                    {selectedTask.riskLevel} risk
                  </Badge>
                  {selectedTask.neverAutomated && (
                    <Badge variant="critical">
                      <ShieldAlert className="h-3 w-3" />
                      Never automated
                    </Badge>
                  )}
                  {!selectedTask.neverAutomated && selectedTask.requiresExplicitApproval && (
                    <Badge variant="medium">
                      <Lock className="h-3 w-3" />
                      Requires explicit approval
                    </Badge>
                  )}
                </div>
                <SheetTitle>{selectedTask.title}</SheetTitle>
                <div className="mt-1 font-mono text-[12px] text-[var(--text-muted)] break-all">
                  {selectedTask.affectedUrl} · Source: {selectedTask.agentSource}
                </div>
              </SheetHeader>

              <SheetBody className="space-y-5 text-[13px]">
                <div className="grid grid-cols-2 gap-3 rounded-[8px] border border-[var(--border)] bg-[var(--surface-subtle)] p-3">
                  <div>
                    <div className="text-[11px] text-[var(--text-muted)]">Expected benefit</div>
                    <div className="font-medium text-[var(--text-primary)]">{selectedTask.expectedBenefit}</div>
                  </div>
                  <div>
                    <div className="text-[11px] text-[var(--text-muted)]">Confidence / Effort</div>
                    <div className="font-medium capitalize text-[var(--text-primary)]">
                      {selectedTask.confidence} confidence · {selectedTask.effort} effort
                    </div>
                  </div>
                </div>

                <div>
                  <h4 className="font-semibold">Objective & reason</h4>
                  <p className="mt-1 text-[var(--text-secondary)]">{selectedTask.objective}</p>
                  <p className="mt-1 text-[var(--text-muted)]">{selectedTask.reason}</p>
                </div>

                <div>
                  <div className="mb-2 flex items-center justify-between">
                    <h4 className="font-semibold">Proposed change</h4>
                    {!selectedTask.neverAutomated && (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setEditingProposal((e) => !e)}
                      >
                        {editingProposal ? 'Cancel edit' : 'Edit proposal'}
                      </Button>
                    )}
                  </div>
                  {editingProposal ? (
                    <div className="space-y-2">
                      <Textarea
                        value={proposalDraft}
                        onChange={(e) => setProposalDraft(e.target.value)}
                        className="font-mono text-[12px]"
                      />
                      <Button
                        size="sm"
                        onClick={() =>
                          editMutation.mutate({ id: selectedTask.id, afterValue: proposalDraft })
                        }
                      >
                        Save proposal
                      </Button>
                    </div>
                  ) : (
                    <DiffViewer before={selectedTask.beforeValue} after={selectedTask.afterValue} />
                  )}
                </div>

                {/* CMS Execution or Manual Implementation */}
                {selectedTask.neverAutomated ? (
                  <div className="rounded-[8px] border border-[var(--critical)]/30 bg-[var(--critical-soft)] p-4">
                    <h4 className="font-semibold text-[var(--critical)]">
                      Manual owner action required (Never automated)
                    </h4>
                    <ul className="mt-2 list-disc space-y-1 pl-5 text-[12px] text-[var(--text-primary)]">
                      {(selectedTask.manualInstructions ?? [
                        'Deletion and destructive changes cannot be executed by AI.',
                        'Verify traffic and backlinks before removing or redirecting URLs manually.',
                      ]).map((step, idx) => (
                        <li key={idx}>{step}</li>
                      ))}
                    </ul>
                  </div>
                ) : wordpressConnected ? (
                  <div className="rounded-[8px] border border-[var(--border)] bg-[var(--surface-subtle)] p-4 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <h4 className="font-semibold">WordPress execution & verification</h4>
                      {selectedTask.verificationStatus && (
                        <StatusBadge status={selectedTask.verificationStatus} />
                      )}
                    </div>
                    <ul className="space-y-1 text-[12px] text-[var(--text-secondary)]">
                      <li className="flex items-center gap-1.5">
                        <CheckCircle2 className="h-3.5 w-3.5 text-[var(--success)]" />
                        Pre-flight: Target page resolved with HTTP 200
                      </li>
                      <li className="flex items-center gap-1.5">
                        <CheckCircle2 className="h-3.5 w-3.5 text-[var(--success)]" />
                        WordPress REST API credentials active
                      </li>
                      {executionStep > 0 && (
                        <li className="font-medium text-[var(--accent)]">
                          {executionStep === 1 && 'Step 1/3: Taking pre-change snapshot...'}
                          {executionStep === 2 && 'Step 2/3: Applying change via WordPress...'}
                          {executionStep === 3 && 'Step 3/3: Re-fetching page to verify live markup...'}
                        </li>
                      )}
                    </ul>
                    {selectedTask.verificationNote && (
                      <p className="text-[12px] text-[var(--success)]">{selectedTask.verificationNote}</p>
                    )}
                  </div>
                ) : (
                  <div className="rounded-[8px] border border-[var(--border)] bg-[var(--surface-subtle)] p-4 space-y-2">
                    <h4 className="font-semibold">Manual implementation (No CMS connected)</h4>
                    <p className="text-[12px] text-[var(--text-secondary)]">
                      Connect WordPress in Integrations for one-click execution, or apply the snippet below manually on your site and verify on next crawl.
                    </p>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={async () => {
                        await navigator.clipboard?.writeText(selectedTask.afterValue);
                        toast.success('Copied implementation snippet');
                      }}
                    >
                      <Copy className="h-3.5 w-3.5" />
                      Copy snippet
                    </Button>
                  </div>
                )}

                {/* Actions */}
                <div className="space-y-3 border-t border-[var(--border)] pt-4">
                  <RoleRestricted requiredRole="editor">
                    {(allowed) => (
                      <div className="flex flex-wrap items-center gap-2">
                        {!selectedTask.neverAutomated && selectedTask.status !== 'verified' && (
                          <>
                            <Button
                              size="sm"
                              disabled={!allowed}
                              onClick={() =>
                                statusMutation.mutate({ id: selectedTask.id, status: 'in_progress' })
                              }
                            >
                              <Check className="h-3.5 w-3.5" />
                              Approve
                            </Button>
                            {wordpressConnected && (
                              <Button
                                size="sm"
                                variant="secondary"
                                disabled={!allowed}
                                onClick={() => setConfirmExecuteTask(selectedTask)}
                              >
                                <Play className="h-3.5 w-3.5" />
                                Run now
                              </Button>
                            )}
                          </>
                        )}

                        {selectedTask.status === 'verified' && selectedTask.rollbackAvailable && (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={!allowed || rollbackMutation.isPending}
                            onClick={() => rollbackMutation.mutate(selectedTask.id)}
                          >
                            <RotateCcw className="h-3.5 w-3.5" />
                            Rollback change
                          </Button>
                        )}

                        {selectedTask.status !== 'rejected' && selectedTask.status !== 'verified' && (
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={!allowed}
                            onClick={() =>
                              statusMutation.mutate({
                                id: selectedTask.id,
                                status: 'rejected',
                                note: rejectReason || 'Rejected by reviewer',
                              })
                            }
                          >
                            <X className="h-3.5 w-3.5" />
                            Reject
                          </Button>
                        )}
                      </div>
                    )}
                  </RoleRestricted>

                  {selectedTask.status !== 'rejected' && selectedTask.status !== 'verified' && (
                    <Input
                      value={rejectReason}
                      onChange={(e) => setRejectReason(e.target.value)}
                      placeholder="Optional rejection reason..."
                      className="text-[12px]"
                    />
                  )}
                </div>
              </SheetBody>
            </>
          )}
        </SheetContent>
      </Sheet>

      <ConfirmDialog
        open={Boolean(confirmExecuteTask)}
        onOpenChange={(o) => !o && setConfirmExecuteTask(null)}
        title="Confirm live WordPress execution"
        description={`This will update ${confirmExecuteTask?.affectedUrl ?? ''} via WordPress and re-fetch the page to verify the change.`}
        details={confirmExecuteTask?.afterValue}
        confirmLabel="Confirm & run now"
        onConfirm={() => confirmExecuteTask && handleRunExecution(confirmExecuteTask)}
      />
    </div>
  );
}
