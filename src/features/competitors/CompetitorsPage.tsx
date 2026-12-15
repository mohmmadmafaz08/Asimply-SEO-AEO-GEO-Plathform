import { useState } from 'react';
import { Navigate, useParams, useSearchParams } from 'react-router-dom';
import { Plus } from 'lucide-react';
import { PageHeader } from '@/src/components/layout/PageHeader';
import { SectionTabs } from '@/src/components/layout/SectionTabs';
import { MetaList } from '@/src/components/shared/MetaList';
import { Notice } from '@/src/components/shared/Notice';
import { ErrorState } from '@/src/components/shared/States';
import { Button } from '@/src/components/ui/button';
import { Skeleton } from '@/src/components/ui/skeleton';
import { formatDateTime } from '@/src/lib/utils';
import { errorMessage } from '@/src/features/audit/useAudit';
import { canEditProject, useWorkspace } from '@/src/features/workspace/ProjectWorkspace';
import { CompetitorDetail } from './CompetitorDetail';
import { applyCompetitorChange, COMPETITOR_TABS, competitorPath, type CompetitorTabId, isCompetitorTab, parseCompetitorSearch } from './competitorParams';
import { CompetitorDialog, type DialogState } from './components/CompetitorDialog';
import { isActive, MAX_COMPETITORS } from './format';
import { ChangesTab } from './tabs/ChangesTab';
import { ComparisonTab } from './tabs/ComparisonTab';
import { ListTab } from './tabs/ListTab';
import { OpportunitiesTab } from './tabs/OpportunitiesTab';
import { OverviewTab } from './tabs/OverviewTab';
import { useAnalyzeCompetitors, useCompetitorOverview, useCompetitorStatus } from './useCompetitors';
import { canAddMore, type CompetitorView } from './view';

const DESCRIPTION = 'How your website compares with competitors, based on their public pages and your own.';

function TabBody({ tab, view }: { tab: CompetitorTabId; view: CompetitorView }) {
  switch (tab) {
    case 'list': return <ListTab view={view} />;
    case 'comparison': return <ComparisonTab view={view} />;
    case 'opportunities': return <OpportunitiesTab view={view} />;
    case 'changes': return <ChangesTab view={view} />;
    case 'overview': return <OverviewTab view={view} />;
  }
}

/** Competitor Intelligence: the confirmed competitors, what their public pages say, and what to do on the own website. */
export function CompetitorsPage() {
  const { project, role } = useWorkspace();
  const { tab } = useParams();
  const [params, setParams] = useSearchParams();
  const overview = useCompetitorOverview(project.id);
  const status = useCompetitorStatus(project.id);
  const analyze = useAnalyzeCompetitors(project.id);
  const [dialog, setDialog] = useState<DialogState | null>(null);

  if (tab !== undefined && !isCompetitorTab(tab)) return <Navigate to={competitorPath(project.id)} replace />;
  const active: CompetitorTabId = isCompetitorTab(tab) ? tab : 'overview';
  const canEdit = canEditProject(role);
  const data = overview.data;
  if (overview.isPending) {
    return (
      <div className="space-y-6">
        <PageHeader title="Competitors" description={DESCRIPTION} />
        <div className="space-y-3" role="status" aria-label="Loading competitors"><Skeleton className="h-9 w-full" /><Skeleton className="h-20 w-full" /><Skeleton className="h-48 w-full" /></div>
      </div>
    );
  }
  if (!data) {
    return (
      <div className="space-y-6">
        <PageHeader title="Competitors" description={DESCRIPTION} />
        <ErrorState title="Could not load competitors" message={errorMessage(overview.error, 'Could not load competitors.')} onRetry={() => void overview.refetch()} />
      </div>
    );
  }

  const running = isActive(data.runs[0]);
  const unavailable = status.data && !status.data.enabled;
  const view: CompetitorView = {
    projectId: project.id, organizationId: project.organizationId, domain: project.domain, canEdit, overview: data, search: parseCompetitorSearch(params),
    update: (change) => setParams(applyCompetitorChange(new URLSearchParams(window.location.search), change), { replace: true }),
    href: (next, change) => competitorPath(project.id, next, change), onAdd: (url = '') => setDialog({ mode: 'add', url }),
    onEdit: (competitor) => setDialog({ mode: 'edit', competitor }),
  };
  const counts: Partial<Record<CompetitorTabId, { count: number; countLabel: string }>> = {
    opportunities: { count: data.opportunities.open, countLabel: 'open opportunities' }, changes: { count: data.new_changes, countLabel: 'changes to review' },
  };
  return (
    <div className="space-y-6">
      <PageHeader title="Competitors" description={DESCRIPTION}
        meta={<MetaList label="Competitor analysis" items={[
          { label: 'Competitors', value: `${data.competitors.length} of ${MAX_COMPETITORS}` },
          { label: 'Last comparison', value: data.report ? formatDateTime(data.report.generated_at) : 'None yet' },
        ]} />}
        actions={canEdit && data.competitors.length > 0 && (
          <>
            <Button variant="outline" disabled={!canAddMore(data)} onClick={() => view.onAdd()}><Plus className="h-3.5 w-3.5" aria-hidden="true" />Add competitor</Button>
            <Button loading={analyze.isPending || running} disabled={Boolean(unavailable) || status.data?.verified === false} onClick={() => analyze.mutate(false)}>
              {running ? 'Analysing…' : 'Analyse competitors'}
            </Button>
          </>
        )} />
      {analyze.error && <Notice tone="critical" role="alert">{errorMessage(analyze.error, 'Could not start the analysis.')}</Notice>}
      {unavailable && (
        <Notice role="note" title="Competitor analysis is not configured on this server">
          You can manage the list and read earlier results. No competitor website is read until an administrator enables it.
        </Notice>
      )}
      {status.data?.verified === false && <Notice role="note">Verify your own website before you analyse competitors.</Notice>}
      <SectionTabs label="Competitors sections" activeId={active}
        tabs={COMPETITOR_TABS.map((item) => ({ ...item, href: view.href(item.id), ...counts[item.id] }))} />
      <TabBody tab={active} view={view} />
      <CompetitorDetail view={view} />
      {dialog && <CompetitorDialog projectId={project.id} state={dialog} onClose={() => setDialog(null)} />}
    </div>
  );
}
