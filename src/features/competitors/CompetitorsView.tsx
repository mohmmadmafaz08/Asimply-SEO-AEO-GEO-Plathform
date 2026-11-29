import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { toast } from 'sonner';
import { Plus } from 'lucide-react';
import { PageHeader } from '@/src/components/layout/PageHeader';
import { Button } from '@/src/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/src/components/ui/dialog';
import { Input } from '@/src/components/ui/input';
import { Label } from '@/src/components/ui/label';
import { Sheet, SheetBody, SheetContent, SheetHeader, SheetTitle } from '@/src/components/ui/sheet';
import { DataTable, type DataTableColumn } from '@/src/components/shared/DataTable';
import { EstimateBadge } from '@/src/components/shared/Badges';
import { RoleRestricted } from '@/src/components/shared/RoleRestricted';
import { competitorsApi } from '@/src/lib/api/workspaceApi';
import { useAppSession } from '@/src/lib/session';
import { formatNumber, formatPercent } from '@/src/lib/utils';
import type { Competitor } from '@/src/lib/types';

const compSchema = z.object({
  name: z.string().min(2, 'Enter competitor name'),
  domain: z.string().min(3, 'Enter domain (e.g. competitor.com)'),
});

export function CompetitorsView() {
  const { activeProject } = useAppSession();
  const projectId = activeProject?.id ?? '';
  const queryClient = useQueryClient();

  const [addOpen, setAddOpen] = useState(false);
  const [selected, setSelected] = useState<Competitor | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: ['competitors', projectId],
    queryFn: () => competitorsApi.list(projectId),
    enabled: Boolean(projectId),
  });

  const form = useForm<z.infer<typeof compSchema>>({
    resolver: zodResolver(compSchema),
    defaultValues: { name: '', domain: '' },
  });

  const addMutation = useMutation({
    mutationFn: (vals: z.infer<typeof compSchema>) => competitorsApi.add(projectId, vals),
    onSuccess: () => {
      toast.success('Competitor added');
      form.reset();
      setAddOpen(false);
      queryClient.invalidateQueries({ queryKey: ['competitors'] });
    },
  });

  const competitors = data?.data ?? [];

  const cols: DataTableColumn<Competitor>[] = [
    {
      key: 'name',
      header: 'Competitor',
      sticky: true,
      sortable: true,
      sortValue: (c) => c.name,
      render: (c) => (
        <div>
          <div className="font-medium text-[var(--text-primary)]">{c.name}</div>
          <div className="font-mono text-[12px] text-[var(--text-muted)]">{c.domain}</div>
        </div>
      ),
    },
    {
      key: 'visibility',
      header: 'SEO visibility',
      align: 'right',
      render: (c) => <span className="tabular-nums">{c.seoVisibilityEstimate ?? '—'}</span>,
    },
    {
      key: 'overlap',
      header: 'Keyword overlap',
      align: 'right',
      render: (c) => <span className="tabular-nums">{formatNumber(c.keywordOverlapCount)}</span>,
    },
    {
      key: 'gaps',
      header: 'Content gaps',
      align: 'right',
      render: (c) => <span className="tabular-nums">{formatNumber(c.contentGapsCount)}</span>,
    },
    {
      key: 'aiShare',
      header: 'AI mention share',
      align: 'right',
      render: (c) => (
        <div className="inline-flex items-center gap-1.5 tabular-nums">
          <span>
            {c.aiMentionShareEstimate !== null ? formatPercent(c.aiMentionShareEstimate) : '—'}
          </span>
          {c.aiMentionShareEstimate !== null && <EstimateBadge />}
        </div>
      ),
    },
    {
      key: 'citations',
      header: 'AI citations',
      align: 'right',
      render: (c) => <span className="tabular-nums">{formatNumber(c.aiCitationsCount)}</span>,
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Competitors"
        description="Compare keyword overlap, content gaps, and sampled AI visibility against competing domains."
        actions={
          <RoleRestricted requiredRole="editor">
            {(allowed) => (
              <Button disabled={!allowed} onClick={() => setAddOpen(true)}>
                <Plus className="h-4 w-4" />
                Add competitor
              </Button>
            )}
          </RoleRestricted>
        }
      />

      <DataTable
        rows={competitors}
        columns={cols}
        getRowKey={(c) => c.id}
        onRowClick={(c) => setSelected(c)}
        loading={isLoading}
        emptyTitle="No competitors tracked yet"
        emptyDescription="Add competitors manually to compare AI mention share and keyword overlap."
        emptyActionLabel="Add competitor"
        onEmptyAction={() => setAddOpen(true)}
      />

      <Sheet open={Boolean(selected)} onOpenChange={(o) => !o && setSelected(null)}>
        <SheetContent>
          {selected && (
            <>
              <SheetHeader>
                <SheetTitle>{selected.name}</SheetTitle>
                <div className="font-mono text-[12px] text-[var(--text-muted)]">{selected.domain}</div>
              </SheetHeader>
              <SheetBody className="space-y-5 text-[13px]">
                <div className="grid grid-cols-2 gap-3 rounded-[8px] border border-[var(--border)] bg-[var(--surface-subtle)] p-3">
                  <div>
                    <div className="text-[11px] text-[var(--text-muted)]">AI mention share (Estimate)</div>
                    <div className="font-mono text-[16px] font-semibold tabular-nums">
                      {selected.aiMentionShareEstimate !== null ? formatPercent(selected.aiMentionShareEstimate) : '—'}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-[var(--text-muted)]">Keyword overlap</div>
                    <div className="font-mono text-[16px] font-semibold tabular-nums">
                      {formatNumber(selected.keywordOverlapCount)}
                    </div>
                  </div>
                </div>
                <div>
                  <h4 className="font-semibold">Key topics</h4>
                  <p className="mt-1 text-[var(--text-secondary)]">
                    {selected.keyTopics.length > 0 ? selected.keyTopics.join(' · ') : 'Not analysed yet'}
                  </p>
                </div>
                <div>
                  <h4 className="font-semibold">Frequently referenced sources</h4>
                  {selected.topReferencedSources.length === 0 ? (
                    <p className="mt-1 text-[var(--text-muted)]">No cited URLs captured yet.</p>
                  ) : (
                    <ul className="mt-1 list-disc space-y-1 pl-5 font-mono text-[12px] text-[var(--text-secondary)]">
                      {selected.topReferencedSources.map((s, i) => (
                        <li key={i}>{s}</li>
                      ))}
                    </ul>
                  )}
                </div>
              </SheetBody>
            </>
          )}
        </SheetContent>
      </Sheet>

      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add competitor</DialogTitle>
            <DialogDescription>Track a competing brand across search and AI visibility tests.</DialogDescription>
          </DialogHeader>
          <form onSubmit={form.handleSubmit((v) => addMutation.mutate(v))} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="comp-name">Brand name</Label>
              <Input id="comp-name" placeholder="CloudPulse" {...form.register('name')} />
              {form.formState.errors.name && (
                <p className="text-[12px] text-[var(--critical)]">{form.formState.errors.name.message}</p>
              )}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="comp-domain">Domain</Label>
              <Input id="comp-domain" placeholder="cloudpulse.io" className="font-mono" {...form.register('domain')} />
              {form.formState.errors.domain && (
                <p className="text-[12px] text-[var(--critical)]">{form.formState.errors.domain.message}</p>
              )}
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setAddOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={addMutation.isPending}>
                Add competitor
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
