import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Archive, ExternalLink, Plus, ShieldCheck } from 'lucide-react';
import { PageHeader } from '@/src/components/layout/PageHeader';
import { Button } from '@/src/components/ui/button';
import { DataTable, type DataTableColumn } from '@/src/components/shared/DataTable';
import { StatusBadge } from '@/src/components/shared/Badges';
import { ConfirmDialog } from '@/src/components/shared/ConfirmDialog';
import { ErrorState } from '@/src/components/shared/States';
import { RoleRestricted } from '@/src/components/shared/RoleRestricted';
import { authApi } from '@/src/lib/api/authApi';
import { useAppSession } from '@/src/lib/session';
import { formatDate, formatNumber } from '@/src/lib/utils';
import type { Project } from '@/src/lib/types';

export function ProjectsView() {
  const { activeOrg, setActiveProjectId, refreshSession } = useAppSession();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [archiveTarget, setArchiveTarget] = useState<Project | null>(null);

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['projects', activeOrg?.id ?? 'all'],
    queryFn: async () => {
      const result = await authApi.getProjects(activeOrg?.id);
      if (!result.ok) throw new Error(result.error?.message ?? 'Could not load website projects');
      return result;
    },
  });

  const archiveMutation = useMutation({
    mutationFn: async (proj: Project) => {
      const result = await authApi.toggleArchiveProject(proj.id, !proj.archived);
      if (!result.ok) throw new Error(result.error?.message ?? 'Could not archive website');
      return result;
    },
    onSuccess: () => {
      toast.success('Website archived');
      setArchiveTarget(null);
      refreshSession();
      queryClient.invalidateQueries({ queryKey: ['projects'] });
    },
    onError: (error) => {
      toast.error(error instanceof Error ? error.message : 'Could not archive website');
    },
  });

  const projects = (data?.data ?? []).filter((p) => !p.archived);

  const columns: DataTableColumn<Project>[] = [
    {
      key: 'name',
      header: 'Website',
      sticky: true,
      sortable: true,
      sortValue: (p) => p.name,
      render: (p) => (
        <div>
          <div className="font-medium text-[var(--text-primary)]">{p.name}</div>
          <div className="font-mono text-[12px] text-[var(--text-muted)]">{p.domain}</div>
        </div>
      ),
    },
    {
      key: 'verification',
      header: 'Ownership',
      render: (p) => <StatusBadge status={p.verificationStatus} />,
    },
    {
      key: 'lastCrawl',
      header: 'Last crawl',
      sortable: true,
      sortValue: (p) => p.lastCrawlAt ?? '',
      render: (p) => <span className="tabular-nums text-[var(--text-secondary)]">{formatDate(p.lastCrawlAt)}</span>,
    },
    {
      key: 'pagesAnalysed',
      header: 'Pages analysed',
      align: 'right',
      sortable: true,
      sortValue: (p) => p.pagesAnalysed ?? -1,
      render: (p) => (
        <span className="tabular-nums">
          {p.pagesAnalysed !== null ? formatNumber(p.pagesAnalysed) : '—'}
        </span>
      ),
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (p) => (
        <div className="flex items-center justify-end gap-1.5">
          {p.verificationStatus !== 'verified' && (
            <Button
              variant="outline"
              size="sm"
              onClick={(e) => {
                e.stopPropagation();
                setActiveProjectId(p.id);
                navigate('/onboarding?step=3');
              }}
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              Verify
            </Button>
          )}
          <Button
            variant="ghost"
            size="sm"
            onClick={(e) => {
              e.stopPropagation();
              setActiveProjectId(p.id);
              navigate('/app/overview');
            }}
          >
            <ExternalLink className="h-3.5 w-3.5" />
            Open
          </Button>
          <RoleRestricted requiredRole="admin">
            {(allowed) => (
              <Button
                variant="ghost"
                size="sm"
                disabled={!allowed}
                onClick={(e) => {
                  e.stopPropagation();
                  setArchiveTarget(p);
                }}
              >
                <Archive className="h-3.5 w-3.5" />
                Archive
              </Button>
            )}
          </RoleRestricted>
        </div>
      ),
    },
  ];

  return (
    <div>
      <PageHeader
        title="Website Projects"
        description="Manage verified domains, ownership checks, and crawl coverage."
        actions={
          <RoleRestricted requiredRole="editor">
            {(allowed) => (
              <Button disabled={!allowed} onClick={() => navigate('/onboarding?step=2')}>
                <Plus className="h-4 w-4" />
                Add website
              </Button>
            )}
          </RoleRestricted>
        }
      />

      {isError ? (
        <ErrorState message="Could not load website projects." onRetry={() => refetch()} />
      ) : (
        <DataTable
          rows={projects}
          columns={columns}
          getRowKey={(p) => p.id}
          loading={isLoading}
          emptyTitle="No websites added yet"
          emptyDescription="Add a website and verify ownership before running technical crawls or AI visibility checks."
          emptyActionLabel="Add your first website"
          onEmptyAction={() => navigate('/onboarding?step=2')}
        />
      )}

      <ConfirmDialog
        open={Boolean(archiveTarget)}
        onOpenChange={(open) => !open && setArchiveTarget(null)}
        title="Archive website project"
        description={`Archiving ${archiveTarget?.domain ?? ''} hides it from active monitoring and stops scheduled crawls.`}
        confirmLabel="Archive website"
        destructive
        loading={archiveMutation.isPending}
        onConfirm={() => archiveTarget && archiveMutation.mutate(archiveTarget)}
      />
    </div>
  );
}
