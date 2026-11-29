import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Play, Square } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/src/components/ui/dialog';
import { Button } from '@/src/components/ui/button';
import { Label } from '@/src/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/src/components/ui/select';
import { Card, CardContent, CardHeader, CardTitle } from '@/src/components/ui/card';
import { StatusBadge } from '@/src/components/shared/Badges';
import { DataTable, type DataTableColumn } from '@/src/components/shared/DataTable';
import { RoleRestricted } from '@/src/components/shared/RoleRestricted';
import { APP_CONFIG } from '@/src/lib/config';
import { seoApi } from '@/src/lib/api/seoApi';
import { useAppSession } from '@/src/lib/session';
import { formatDateTime, formatNumber } from '@/src/lib/utils';
import type { CrawlJob } from '@/src/lib/types';

export function RunCrawlDialog({
  open,
  onOpenChange,
  onStarted,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onStarted: (job: CrawlJob) => void;
}) {
  const { activeOrg, activeProject, user } = useAppSession();
  const plan = APP_CONFIG.plans.find((p) => p.id === (activeOrg?.planId ?? 'starter')) ?? APP_CONFIG.plans[0];
  const maxPages = plan.limits.pagesPerCrawl;

  const presets = [50, 100, 250, 500, 1500, 5000].filter((n) => n <= maxPages);
  if (!presets.includes(maxPages)) presets.push(maxPages);

  const [limit, setLimit] = useState<string>(String(presets[presets.length - 1] ?? maxPages));
  const isVerified = activeProject?.verificationStatus === 'verified';

  const startMutation = useMutation({
    mutationFn: () =>
      seoApi.startCrawl(activeProject?.id ?? '', Number(limit), user?.fullName ?? 'Workspace user'),
    onSuccess: (res) => {
      if (res.ok && res.data) {
        toast.success('Crawl queued');
        onStarted(res.data);
        onOpenChange(false);
      } else {
        toast.error(res.error?.message ?? 'Could not start crawl');
      }
    },
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Run website crawl</DialogTitle>
          <DialogDescription>
            Discover and audit pages on{' '}
            <span className="font-mono text-[var(--text-primary)]">{activeProject?.domain}</span>.
          </DialogDescription>
        </DialogHeader>

        {!isVerified ? (
          <div className="rounded-[8px] border border-[var(--medium)]/40 bg-[var(--medium-soft)] p-3.5 text-[13px] text-[var(--text-primary)]">
            Crawling is limited to verified websites. Complete ownership verification first.
          </div>
        ) : (
          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label>Page limit ({plan.name} plan max: {formatNumber(maxPages)} pages)</Label>
              <Select value={limit} onValueChange={setLimit}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {presets.map((n) => (
                    <SelectItem key={n} value={String(n)}>
                      Up to {formatNumber(n)} pages
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <p className="text-[12px] text-[var(--text-muted)]">
              Respects robots.txt directives and checks status codes, metadata, headings, schema, and canonical tags.
            </p>
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            disabled={!isVerified || startMutation.isPending}
            onClick={() => startMutation.mutate()}
          >
            <Play className="h-3.5 w-3.5" />
            {startMutation.isPending ? 'Starting...' : 'Start crawl'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function CrawlHistorySection({
  activeCrawl,
  onClearActiveCrawl,
  onOpenRunDialog,
}: {
  activeCrawl: CrawlJob | null;
  onClearActiveCrawl: () => void;
  onOpenRunDialog: () => void;
}) {
  const { activeProject } = useAppSession();
  const queryClient = useQueryClient();
  const [liveJob, setLiveJob] = useState<CrawlJob | null>(activeCrawl);

  useEffect(() => {
    setLiveJob(activeCrawl);
  }, [activeCrawl]);

  const { data, isLoading } = useQuery({
    queryKey: ['seo', 'crawls', activeProject?.id ?? 'none'],
    queryFn: () => seoApi.getCrawls(activeProject?.id ?? ''),
    enabled: Boolean(activeProject?.id),
  });

  const cancelMutation = useMutation({
    mutationFn: (crawlId: string) => seoApi.cancelCrawl(crawlId),
    onSuccess: () => {
      toast.info('Crawl cancelled');
      setLiveJob((j) => (j ? { ...j, status: 'cancelled' } : null));
      queryClient.invalidateQueries({ queryKey: ['seo', 'crawls'] });
    },
  });

  const columns: DataTableColumn<CrawlJob>[] = [
    {
      key: 'id',
      header: 'Crawl ID',
      render: (c) => <span className="font-mono text-[12px]">{c.id}</span>,
    },
    {
      key: 'status',
      header: 'Status',
      render: (c) => <StatusBadge status={c.status} />,
    },
    {
      key: 'discovered',
      header: 'Discovered',
      align: 'right',
      render: (c) => <span className="tabular-nums">{formatNumber(c.pagesDiscovered)}</span>,
    },
    {
      key: 'analysed',
      header: 'Analysed',
      align: 'right',
      render: (c) => <span className="tabular-nums">{formatNumber(c.pagesAnalysed)}</span>,
    },
    {
      key: 'errors',
      header: 'Errors',
      align: 'right',
      render: (c) => <span className="tabular-nums">{formatNumber(c.errorsCount)}</span>,
    },
    {
      key: 'startedAt',
      header: 'Started',
      render: (c) => <span className="text-[12px] text-[var(--text-secondary)] tabular-nums">{formatDateTime(c.startedAt)}</span>,
    },
  ];

  const historyRows = liveJob
    ? [liveJob, ...(data?.data ?? []).filter((c) => c.id !== liveJob.id)]
    : data?.data ?? [];

  return (
    <div className="space-y-4">
      {liveJob && (liveJob.status === 'queued' || liveJob.status === 'running') && (
        <Card>
          <CardHeader className="pb-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <CardTitle>Active crawl job</CardTitle>
                <StatusBadge status={liveJob.status} />
              </div>
              <RoleRestricted requiredRole="editor">
                {(allowed) => (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={!allowed || cancelMutation.isPending}
                    onClick={() => cancelMutation.mutate(liveJob.id)}
                  >
                    <Square className="h-3.5 w-3.5" />
                    Cancel crawl
                  </Button>
                )}
              </RoleRestricted>
            </div>
          </CardHeader>
          <CardContent className="grid grid-cols-2 gap-4 pt-2 sm:grid-cols-4">
            <div>
              <div className="text-[12px] text-[var(--text-muted)]">Page limit</div>
              <div className="font-mono text-[16px] font-semibold tabular-nums">{formatNumber(liveJob.pageLimit)}</div>
            </div>
            <div>
              <div className="text-[12px] text-[var(--text-muted)]">Pages discovered</div>
              <div className="font-mono text-[16px] font-semibold tabular-nums">{formatNumber(liveJob.pagesDiscovered)}</div>
            </div>
            <div>
              <div className="text-[12px] text-[var(--text-muted)]">Pages analysed</div>
              <div className="font-mono text-[16px] font-semibold tabular-nums">{formatNumber(liveJob.pagesAnalysed)}</div>
            </div>
            <div>
              <div className="text-[12px] text-[var(--text-muted)]">Crawl errors</div>
              <div className="font-mono text-[16px] font-semibold tabular-nums">{formatNumber(liveJob.errorsCount)}</div>
            </div>
          </CardContent>
        </Card>
      )}

      {liveJob && liveJob.status === 'cancelled' && (
        <div className="flex items-center justify-between rounded-[8px] border border-[var(--border)] bg-[var(--surface-subtle)] px-4 py-2 text-[12px] text-[var(--text-secondary)]">
          <span>Crawl {liveJob.id} was cancelled before completion.</span>
          <Button variant="ghost" size="sm" onClick={onClearActiveCrawl}>
            Dismiss
          </Button>
        </div>
      )}

      <DataTable
        rows={historyRows}
        columns={columns}
        getRowKey={(c) => c.id}
        loading={isLoading}
        emptyTitle="No crawls executed yet"
        emptyDescription="Run your first website crawl to discover pages, indexability issues, and structured data."
        emptyActionLabel="Run first crawl"
        onEmptyAction={onOpenRunDialog}
      />
    </div>
  );
}
