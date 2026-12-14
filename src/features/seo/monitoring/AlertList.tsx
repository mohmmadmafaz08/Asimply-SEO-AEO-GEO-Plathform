import { BellOff } from 'lucide-react';
import { EmptyState } from '@/src/components/shared/States';
import { StatusText } from '@/src/components/shared/Dot';
import type { EventStatus, MonitoringStatus, PerformanceEvent } from '@/src/lib/api/monitoringSchemas';
import { formatDateTime } from '@/src/lib/utils';
import { errorMessage } from '@/src/features/audit/useAudit';
import { useCursorPages } from '@/src/features/audit/cursorPages';
import { Pager } from '@/src/features/audit/components/primitives';
import { InlineError, InlineLoading } from '@/src/features/audit/components/states';
import { formatRange } from '../dateRange';
import { ALERT_VIEWS, type AlertView } from '../seoParams';
import type { SeoView } from '../view';
import { Panel } from '../components/Panel';
import { MeasuredLabel, PriorityPill, Segmented } from '../components/primitives';
import { changeText, eventTitle, PERSISTENCE_TEXT, scopeText, STATUS_LABELS, STATUS_TONES } from './format';
import { useEvents } from './useMonitoring';

const PAGE_SIZE = 20;
const VIEW_STATUSES: Record<AlertView, EventStatus[]> = {
  open: ['new', 'investigating'], resolved: ['resolved'], ignored: ['ignored'], all: ['new', 'investigating', 'resolved', 'ignored'],
};
const VIEW_LABELS: Record<AlertView, string> = { open: 'Open', resolved: 'Resolved', ignored: 'Ignored', all: 'All' };

function AlertRow({ event, onOpen }: { event: PerformanceEvent; onOpen: () => void }) {
  return (
    <li>
      <button type="button" onClick={onOpen} className="block w-full space-y-1.5 px-4 py-3 text-left transition-colors hover:bg-subtle -outline-offset-2">
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <PriorityPill priority={event.severity} />
          <span className="min-w-0 flex-1 break-words text-sm font-medium text-primary">{eventTitle(event)}</span>
          <StatusText tone={STATUS_TONES[event.status]}>{STATUS_LABELS[event.status]}</StatusText>
        </span>
        <span className="block text-sm tabular-nums text-primary">{changeText(event)}</span>
        <span className="block text-xs text-secondary">
          {formatRange(event.current_start, event.current_end)} vs {formatRange(event.baseline_start, event.baseline_end)}
          {' · '}{PERSISTENCE_TEXT[event.persistence]} · {scopeText(event.scope, event.monitored)}
          {event.condition === 'cleared' ? ' · no longer detected' : ''}
          {' · '}detected {formatDateTime(event.first_detected_at)}
        </span>
      </button>
    </li>
  );
}

/** Detected changes, newest first. Severity has a stated basis; the status is the team's own tracking. */
export function AlertList({ view, status }: { view: SeoView; status: MonitoringStatus }) {
  const alerts = view.search.alerts;
  const filters = { status: VIEW_STATUSES[alerts] };
  const pages = useCursorPages(JSON.stringify(filters));
  const result = useEvents(view.projectId, { filters, cursor: pages.cursor, limit: PAGE_SIZE });
  const counts = result.data?.counts;
  const label = (id: AlertView) => {
    if (!counts) return VIEW_LABELS[id];
    const total = id === 'open' ? counts.new + counts.investigating : id === 'all' ? counts.new + counts.investigating + counts.resolved + counts.ignored : counts[id];
    return `${VIEW_LABELS[id]} (${total})`;
  };
  const quiet = status.evaluation?.outcome !== 'evaluated';
  return (
    <Panel title="Alerts" label={<MeasuredLabel>Detected from measured Search Console data</MeasuredLabel>}>
      <Segmented label="Alert status" value={alerts} onChange={(next) => view.update({ alerts: next })}
        options={ALERT_VIEWS.map((id) => ({ id, label: label(id) }))} />
      {result.isPending ? <InlineLoading label="Loading alerts" />
        : result.isError || !result.data ? <InlineError message={errorMessage(result.error, 'Could not load the alerts.')} onRetry={() => void result.refetch()} />
        : result.data.total === 0 ? (
          <EmptyState icon={<BellOff className="h-5 w-5" aria-hidden="true" />}
            title={alerts === 'open' ? 'No open alerts' : `No ${VIEW_LABELS[alerts].toLowerCase()} alerts`}
            description={alerts !== 'open' ? 'Alerts appear here when their status is changed.'
              : quiet ? 'Nothing has been evaluated yet: the status above says why. Alerts appear when the rules can compare two complete weeks.'
              : 'The latest evaluation found no change that meets the rules. A quiet week is a result too: it means no change was large and consistent enough.'} />
        ) : (
          <>
            <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line" aria-label="Alerts">
              {result.data.items.map((event) => <AlertRow key={event.id} event={event} onOpen={() => view.update({ event: event.id })} />)}
            </ul>
            <Pager label="Alert pages" pageNumber={pages.pageNumber} pageSize={PAGE_SIZE} total={result.data.total} hasMore={result.data.has_more}
              snapshot="final" onPrevious={pages.previous} onNext={() => result.data?.next_cursor && pages.next(result.data.next_cursor)} />
          </>
        )}
    </Panel>
  );
}
