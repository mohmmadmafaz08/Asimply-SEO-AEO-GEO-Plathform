import { useEffect, useRef, useState } from 'react';
import { Link, Navigate, useParams, useSearchParams } from 'react-router-dom';
import { ErrorState } from '@/src/components/shared/States';
import { Skeleton } from '@/src/components/ui/skeleton';
import { startGscConnection } from '@/src/lib/api/seoConnectionApi';
import { cn } from '@/src/lib/utils';
import { canEditProject, canManageOrganization, useWorkspace } from '@/src/features/workspace/ProjectWorkspace';
import { errorMessage } from '@/src/features/audit/useAudit';
import { lastFinalDate, reportingRange } from './dateRange';
import { applySeoChange, isSeoTab, parseSeoSearch, SEO_TABS, type SeoSearchChange, seoPath, type SeoTabId } from './seoParams';
import { useGscConfigured, useSeoStatus, useSyncGsc } from './useSeo';
import { SeoHeader } from './components/SeoHeader';
import { ConnectionSheet } from './components/ConnectionSheet';
import { RangeBar } from './components/RangeBar';
import { SeoTabBody } from './SeoTabBody';
import type { SeoView } from './view';

export function SeoIntelligence() {
  const { project, role } = useWorkspace();
  const { tab } = useParams();
  const [params, setParams] = useSearchParams();
  const search = parseSeoSearch(params);
  const status = useSeoStatus(project.id);
  const configured = useGscConfigured();
  const sync = useSyncGsc(project.id);
  const [manageOpen, setManageOpen] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [connectError, setConnectError] = useState<string | null>(null);
  const nav = useRef<HTMLElement>(null);
  useEffect(() => {
    const strip = nav.current;
    const current = strip?.querySelector<HTMLElement>('[aria-current="page"]');
    if (strip && current) strip.scrollLeft = Math.max(0, current.offsetLeft - (strip.clientWidth - current.offsetWidth) / 2);
  }, [tab, status.isPending]);
  // A new authorization without a property: open the property picker once.
  const authorized = status.data?.connection?.status === 'authorized';
  useEffect(() => { if (authorized && canEditProject(role)) setManageOpen(true); }, [authorized, role]);

  if (tab !== undefined && !isSeoTab(tab)) return <Navigate to={seoPath(project.id)} replace />;
  const activeTab: SeoTabId = isSeoTab(tab) ? tab : 'overview';
  // Changes apply to the live URL (a second quick change must not be computed from a stale render).
  const update = (change: SeoSearchChange) => setParams(applySeoChange(new URLSearchParams(window.location.search), change), { replace: true });

  if (status.isPending) {
    return <div className="space-y-4" role="status" aria-label="Loading SEO Intelligence"><Skeleton className="h-28 w-full" /><Skeleton className="h-64 w-full" /></div>;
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
  const webRange = webEnd ? reportingRange(webEnd, search.days, search.compare) : null;
  const typeRange = typeEnd ? reportingRange(typeEnd, search.days, search.compare) : null;
  const view: SeoView = {
    projectId: project.id, organizationId: project.organizationId, canEdit: canEditProject(role), status: status.data,
    configured: configured.data ?? null, search, update, onConnect: () => void connect(),
    webScope: webRange ? { searchType: 'web', range: webRange } : null,
    typeScope: typeRange ? { searchType: search.type, range: typeRange } : null,
    href: (tabId, extra) => seoPath(project.id, tabId, params, extra),
  };
  const isPerformance = activeTab === 'performance';

  return (
    <div className="space-y-5">
      <SeoHeader domain={project.domain} status={status.data} configured={configured.data ?? null} canEdit={view.canEdit}
        lastFinal={webEnd} connecting={connecting} syncing={sync.isPending}
        actionError={connectError ?? (sync.error ? errorMessage(sync.error, 'Could not start the synchronization.') : null)}
        onConnect={() => void connect()} onSync={() => sync.mutate()} onManage={() => setManageOpen(true)} />
      <nav ref={nav} aria-label="SEO Intelligence sections" className="flex gap-1 overflow-x-auto border-b border-[var(--border)]">
        {SEO_TABS.map((item) => (
          <Link key={item.id} to={view.href(item.id)} aria-current={item.id === activeTab ? 'page' : undefined}
            className={cn('-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-[13px] font-medium transition-colors',
              item.id === activeTab ? 'border-[var(--accent)] text-[var(--text-primary)]'
                : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]')}>
            {item.label}
          </Link>
        ))}
      </nav>
      {activeTab !== 'opportunities' && (webEnd || typeEnd) && (
        <RangeBar days={search.days} compare={search.compare} range={isPerformance ? typeRange : webRange}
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
