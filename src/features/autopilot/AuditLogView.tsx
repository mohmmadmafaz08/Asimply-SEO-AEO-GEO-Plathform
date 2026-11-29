import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { PageHeader } from '@/src/components/layout/PageHeader';
import { DataTable, type DataTableColumn } from '@/src/components/shared/DataTable';
import { FilterBar } from '@/src/components/shared/FilterBar';
import { StatusBadge } from '@/src/components/shared/Badges';
import { autopilotApi } from '@/src/lib/api/autopilotApi';
import { useAppSession } from '@/src/lib/session';
import { formatDateTime } from '@/src/lib/utils';
import type { ExecutionLog } from '@/src/lib/types';

export function AuditLogView() {
  const { activeProject } = useAppSession();
  const [search, setSearch] = useState('');

  const { data, isLoading } = useQuery({
    queryKey: ['autopilot', 'logs', activeProject?.id ?? 'none'],
    queryFn: () => autopilotApi.getExecutionLogs(activeProject?.id ?? ''),
    enabled: Boolean(activeProject?.id),
  });

  const rows = (data?.data ?? []).filter((l) => {
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return (
      l.actor.toLowerCase().includes(q) ||
      l.action.toLowerCase().includes(q) ||
      l.targetUrl.toLowerCase().includes(q)
    );
  });

  const cols: DataTableColumn<ExecutionLog>[] = [
    {
      key: 'timestamp',
      header: 'Time',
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
      header: 'Target',
      render: (l) => <span className="font-mono text-[12px] text-[var(--text-secondary)]">{l.targetUrl}</span>,
    },
    {
      key: 'diff',
      header: 'Before / After',
      render: (l) => (
        <div className="max-w-xs text-[11px] font-mono text-[var(--text-muted)]">
          <div className="truncate">- {l.beforeSummary}</div>
          <div className="truncate text-[var(--text-primary)]">+ {l.afterSummary}</div>
        </div>
      ),
    },
    {
      key: 'result',
      header: 'Result',
      render: (l) => <StatusBadge status={l.result} />,
    },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Execution Audit Log"
        description="Immutable trail of every approved action, CMS deployment, verification check, and rollback."
      />
      <FilterBar
        search={search}
        onSearchChange={setSearch}
        searchPlaceholder="Filter by actor, URL, or action..."
      />
      <DataTable
        rows={rows}
        columns={cols}
        getRowKey={(l) => l.id}
        loading={isLoading}
        emptyTitle="No audit events yet"
        emptyDescription="Actions approved or executed through AI Autopilot appear here with before/after summaries."
      />
    </div>
  );
}
