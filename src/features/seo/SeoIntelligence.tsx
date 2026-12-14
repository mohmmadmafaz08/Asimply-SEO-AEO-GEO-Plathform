import { useEffect, useState } from 'react';
import { Navigate, useParams, useSearchParams } from 'react-router-dom';
import { SectionTabs } from '@/src/components/layout/SectionTabs';
import { ErrorState } from '@/src/components/shared/States';
import { Skeleton } from '@/src/components/ui/skeleton';
import { startGscConnection } from '@/src/lib/api/seoConnectionApi';
import { canEditProject, canManageOrganization, useWorkspace } from '@/src/features/workspace/ProjectWorkspace';
import { errorMessage } from '@/src/features/audit/useAudit';
import { customRange, lastFinalDate, reportingRange } from './dateRange';
import { applySeoChange, isSeoTab, MAX_CUSTOM_DAYS, parseSeoSearch, SEO_TABS, type SeoSearch, type SeoSearchChange, seoPath, type SeoTabId } from './seoParams';
import { useGscConfigured, useSeoStatus, useSyncGsc } from './useSeo';
import { useMonitoringStatus } from './monitoring/useMonitoring';
import { SeoHeader } from './components/SeoHeader';
import { ConnectionSheet } from './components/ConnectionSheet';
import { RangeBar } from './components/RangeBar';
import { SeoTabBody } from './SeoTabBody';
import type { SeoView } from './view';

/** The custom range when it fits the collected data, otherwise the preset ending at the last final day. */
function rangeFor(search: SeoSearch, end: string | null) {
  if (!end) return null;
  const custom = search.from && search.to ? customRange(search.from, search.to, search.compare, end, MAX_CUSTOM_DAYS) : null;
  return custom ?? reportingRange(end, search.days, search.compare);
}

export function SeoIntelligence() {
  const { project, role } = useWorkspace();
  const { tab } = useParams();
  const [params, setParams] = useSearchParams();
  const search = parseSeoSearch(params);
  const status = useSeoStatus(project.id);
  const configured = useGscConfigured();
  const sync = useSyncGsc(project.id);
  const monitoring = useMonitoringStatus(project.id);
  const [manageOpen, setManageOpen] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [connectError, setConnectError] = useState<string | null>(null);
  // A new authorization without a property: open the property picker once.
  const authorized = status.data?.connection?.status === 'authorized';
  useEffect(() => { if (authorized && canEditProject(role)) setManageOpen(true); }, [authorized, role]);

  if (tab !== undefined && !isSeoTab(tab)) return <Navigate to={seoPath(project.id)} replace />;
  const activeTab: SeoTabId = isSeoTab(tab) ? tab : 'overview';
  // Changes apply to the live URL (a second quick change must not be computed from a stale render).
  const update = (change: SeoSearchChange) => setParams(applySeoChange(new URLSearchParams(window.location.search), change), { replace: true });

  if (status.isPending) {
    return <div className="space-y-4" role="status" aria-label="Loading SEO Intelligence"><Skeleton className="h-7 w-48" /><Skeleton className="h-9 w-full" /><Skeleton className="h-20 w-full" /><Skeleton className="h-64 w-full" /></div>;
  }
  if (status.isError) {
    return <ErrorState title="Could not load SEO Intelligence" message={errorMessage(status.error, 'SEO data could not be loaded.')} onRetry={() => void status.refetch()} />;
  }

  const connect = async () => {
    setConnecting(true);
    setConnectError(null);
    const result = await startGscConnection(project.id);
    if (result.ok && result.data) window.location.assign(result.data.authorizationUrl);
    else {
      setConnectError(result.error?.message ?? 'Could not start connecting Search Console.');
      setConnecting(false);
    }
  };

  const webEnd = lastFinalDate(status.data, 'web');
  const typeEnd = lastFinalDate(status.data, search.type);
  const webRange = rangeFor(search, webEnd);
  const typeRange = rangeFor(search, typeEnd);
  const custom = search.from && search.to && webRange?.start === search.from ? { from: search.from, to: search.to } : null;
  const openAlerts = monitoring.data ? monitoring.data.alerts.new + monitoring.data.alerts.investigating : 0;
  const view: SeoView = {
    projectId: project.id, organizationId: project.organizationId, canEdit: canEditProject(role), status: status.data,
    configured: configured.data ?? null, search, update, onConnect: () => void connect(),
    webScope: webRange ? { searchType: 'web', range: webRange } : null,
    typeScope: typeRange ? { searchType: search.type, range: typeRange } : null,
    href: (tabId, extra) => seoPath(project.id, tabId, params, extra),
  };
  const isPerformance = activeTab === 'performance';

  return (
    <div className="space-y-6">
      <SeoHeader domain={project.domain} status={status.data} configured={configured.data ?? null} canEdit={view.canEdit}
        lastFinal={webEnd} connecting={connecting} syncing={sync.isPending}
        actionError={connectError ?? (sync.error ? errorMessage(sync.error, 'Could not start the synchronization.') : null)}
        onConnect={() => void connect()} onSync={() => sync.mutate()} onManage={() => setManageOpen(true)} />
      <SectionTabs label="SEO Intelligence sections" activeId={activeTab} 
        tabs={SEO_TABS.map((item) => ({ ...item, href: view.href(item.id), ...(item.id === 'monitoring' ? { count: openAlerts, countLabel: 'open alerts' } : {}) }))} />
      {/* Algorithm updates compare fixed windows around each update, so the reporting range does not apply there. */}
      {activeTab !== 'opportunities' && activeTab !== 'updates' && (webEnd || typeEnd) && (
        <RangeBar days={search.days} compare={search.compare} range={isPerformance ? typeRange : webRange} custom={custom}
          lastFinal={isPerformance ? typeEnd : webEnd}
          searchType={isPerformance ? search.type : undefined}
          onChange={(change) => update({ ...change, query: null, page: null })} />
      )}
      <SeoTabBody tab={activeTab} view={view} />
      {view.canEdit && (
        <ConnectionSheet projectId={project.id} status={status.data} open={manageOpen} onOpenChange={setManageOpen}
          canDeleteData={canManageOrganization(role)} />
      )}
    </div>
  );
}
