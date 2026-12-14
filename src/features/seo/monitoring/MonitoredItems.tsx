import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '@/src/components/ui/button';
import { EmptyState } from '@/src/components/shared/States';
import type { Monitored, MonitoredKeyword, MonitoredPage } from '@/src/lib/api/monitoringSchemas';
import { errorMessage } from '@/src/features/audit/useAudit';
import { InlineError, InlineLoading } from '@/src/features/audit/components/states';
import { formatCount, formatCtr, formatPosition } from '../format';
import { listScope, searchDataReason, type SeoView } from '../view';
import { Panel } from '../components/Panel';
import { CoverageNote, DeltaText, MeasuredLabel } from '../components/primitives';
import { clicksChange, Stat } from '../components/RowTable';
import { KeywordMonitoringEditor } from './KeywordMonitoringEditor';
import { useMonitored, useStopMonitoringPage } from './useMonitoring';

function Metrics({ item, comparing }: { item: Pick<MonitoredKeyword, 'current' | 'previous'>; comparing: boolean }) {
  return (
    <dl className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-5">
      <Stat label="Clicks" value={formatCount(item.current?.clicks)} />
      <Stat label="Impressions" value={formatCount(item.current?.impressions)} />
      <Stat label="CTR" value={formatCtr(item.current?.ctr)} />
      <Stat label="Avg. position" value={formatPosition(item.current?.position)} />
      {comparing && <Stat label="Clicks change" value={<DeltaText value={clicksChange(item.current, item.previous)} />} />}
    </dl>
  );
}

const alertText = (count: number) => (count === 0 ? null : `${count} open alert${count === 1 ? '' : 's'}`);

function KeywordRow({ view, keyword, data, comparing }: { view: SeoView; keyword: MonitoredKeyword; data: Monitored; comparing: boolean }) {
  const [editing, setEditing] = useState(false);
  const top = keyword.top_page;
  const mismatch = keyword.target_page_key && top?.page_key && top.page_key !== keyword.target_page_key;
  return (
    <li className="space-y-2 px-4 py-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 space-y-0.5">
          <button type="button" className="text-left text-sm text-primary hover:underline" onClick={() => view.update({ query: keyword.key_hash })}>{keyword.keyword}</button>
          <p className="break-words text-xs text-muted">
            Target: {keyword.target_page ?? 'none'}
            {top?.page ? ` · top landing page in this range: ${top.page}` : keyword.current ? '' : ' · not observed in this range'}
            {alertText(keyword.alerts) && ` · ${alertText(keyword.alerts)}`}
          </p>
          {mismatch && <p className="text-xs text-secondary">Google showed a different page than the target most often for this keyword in this range.</p>}
        </div>
        {view.canEdit && !editing && <Button size="sm" variant="ghost" onClick={() => setEditing(true)}>Group and target</Button>}
      </div>
      <Metrics item={keyword} comparing={comparing} />
      {editing && <KeywordMonitoringEditor projectId={view.projectId} keyword={keyword} pages={data.pages} groups={data.groups} onDone={() => setEditing(false)} />}
    </li>
  );
}

function groupsOf(keywords: MonitoredKeyword[]): [string, MonitoredKeyword[]][] {
  const groups = new Map<string, MonitoredKeyword[]>();
  for (const keyword of keywords) {
    const name = keyword.topic_group ?? 'No topic group';
    groups.set(name, [...(groups.get(name) ?? []), keyword]);
  }
  return [...groups];
}

function PageRow({ view, page, comparing }: { view: SeoView; page: MonitoredPage; comparing: boolean }) {
  const stop = useStopMonitoringPage(view.projectId);
  return (
    <li className="space-y-2 px-4 py-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 space-y-0.5">
          <button type="button" className="break-all text-left font-mono text-xs text-primary hover:underline" onClick={() => view.update({ page: page.page_key })}>
            {page.page ?? 'Page not seen in Search Console or the latest audit'}
          </button>
          {alertText(page.alerts) && <p className="text-xs text-muted">{alertText(page.alerts)}</p>}
        </div>
        {view.canEdit && <Button size="sm" variant="ghost" loading={stop.isPending} onClick={() => stop.mutate(page.id)}>Stop monitoring</Button>}
      </div>
      <Metrics item={page} comparing={comparing} />
      {stop.error && <p role="alert" className="text-xs text-critical">{errorMessage(stop.error, 'Could not remove the page.')}</p>}
    </li>
  );
}

/**
 * Saved keywords (each one is monitored) by topic group, and the pages the team chose to monitor. Their metrics are
 * Search Console's for the selected range. They are always evaluated by the rules, besides the 20 largest pages and queries.
 */
export function MonitoredItems({ view }: { view: SeoView }) {
  const scope = listScope(view);
  const result = useMonitored(view.projectId, scope.range);
  const reason = searchDataReason(view);
  const comparing = scope.range.compareStart !== null;
  const data = result.data;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-x-12 gap-y-10 2xl:grid-cols-2">
      <Panel title="Monitored keywords" label={<MeasuredLabel>Measured · saved keywords</MeasuredLabel>} moreHref={view.href('keywords', { view: 'saved' })}
        moreLabel="Manage saved keywords">
        {reason && <p className="text-xs text-secondary">{reason}</p>}
        {result.isPending ? <InlineLoading label="Loading monitored keywords" />
          : result.isError || !data ? <InlineError message={errorMessage(result.error, 'Could not load monitored keywords.')} onRetry={() => void result.refetch()} />
          : data.keywords.length === 0 ? (
            <EmptyState title="No monitored keywords" description="Every saved keyword is monitored. Save queries from Search Console or add keywords in Keywords → Saved."
              secondaryAction={<Link to={view.href('keywords', { view: 'saved' })} className="text-sm font-medium text-accent hover:underline">Go to saved keywords</Link>} />
          ) : (
            <div className="space-y-5">
              {groupsOf(data.keywords).map(([name, keywords]) => (
                <section key={name} aria-label={`Topic group ${name}`} className="space-y-2">
                  <h3 className="text-sm font-medium text-primary">{name} <span className="font-normal text-muted">({keywords.length})</span></h3>
                  <ul className="divide-y divide-line rounded-lg border border-line">
                    {keywords.map((keyword) => <KeywordRow key={keyword.id} view={view} keyword={keyword} data={data} comparing={comparing} />)}
                  </ul>
                </section>
              ))}
              <CoverageNote coverage={data.coverage.query} label="Query data" />
              <p className="text-xs text-muted">Average position is Google's impression-weighted average for the range, not a live ranking.</p>
            </div>
          )}
      </Panel>
      <Panel title="Monitored pages" label={<MeasuredLabel>Measured · up to 50 pages</MeasuredLabel>} moreHref={view.href('pages')} moreLabel="Choose pages">
        {result.isPending ? <InlineLoading label="Loading monitored pages" />
          : result.isError || !data ? <InlineError message={errorMessage(result.error, 'Could not load monitored pages.')} onRetry={() => void result.refetch()} />
          : data.pages.length === 0 ? (
            <EmptyState title="No monitored pages" description="Open a page in Pages and choose “Monitor this page” to watch it closely. The 20 pages with the most clicks are always evaluated." />
          ) : (
            <div className="space-y-3">
              <ul className="divide-y divide-line rounded-lg border border-line">
                {data.pages.map((page) => <PageRow key={page.id} view={view} page={page} comparing={comparing} />)}
              </ul>
              <CoverageNote coverage={data.coverage.page} label="Page data" />
            </div>
          )}
      </Panel>
    </div>
  );
}
