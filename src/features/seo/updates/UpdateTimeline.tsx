import { CalendarX } from 'lucide-react';
import { EmptyState } from '@/src/components/shared/States';
import { StatusText } from '@/src/components/shared/Dot';
import type { UpdateList, UpdateListItem } from '@/src/lib/api/updatesSchemas';
import type { SeoView } from '../view';
import { formatDay, formatRange } from '../dateRange';
import { UPDATE_STATUSES, UPDATE_TYPES } from '../seoParams';
import { Panel } from '../components/Panel';
import { Segmented } from '../components/primitives';
import { changeLabel, KIND_LABELS, kindGroup, OUTCOME_LABELS, OUTCOME_TONES, REVISED_SINCE, stageText, TYPE_FILTER_LABELS } from './format';

const STATUS_LABELS = { all: 'All', ongoing: 'Rolling out', completed: 'Completed' } as const;

/** Whether this project's collected data reaches the update's period: the honest answer before any classification. */
function overlapText(update: UpdateListItem, range: UpdateList['data_range']): string {
  if (!range?.first_day || !range.last_day) return 'No Search Console data collected for this project';
  if (range.last_day < update.start_date) return `Project data ends ${formatDay(range.last_day)}, before this update`;
  if (range.first_day > update.start_date) return `Project data starts ${formatDay(range.first_day)}, after the update began (no baseline)`;
  return 'Project data covers this period';
}

function UpdateRow({ update, range, onOpen }: { update: UpdateListItem; range: UpdateList['data_range']; onOpen: () => void }) {
  const a = update.assessment;
  return (
    <li>
      <button type="button" onClick={onOpen} className="block w-full space-y-1.5 px-4 py-3 text-left transition-colors hover:bg-subtle -outline-offset-2">
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="min-w-0 flex-1 break-words text-sm font-medium text-primary">{update.title}</span>
          {a ? <StatusText tone={OUTCOME_TONES[a.outcome]}>{OUTCOME_LABELS[a.outcome]}{a.stage !== 'final' && stageText(a.outcome, a.stage) ? ` · ${stageText(a.outcome, a.stage).toLowerCase()}` : ''}</StatusText>
            : <span className="text-xs text-muted">Not assessed</span>}
        </span>
        <span className="block text-xs text-secondary">
          {KIND_LABELS[update.kind]} · {update.end_date ? formatRange(update.start_date, update.end_date) : `Since ${formatDay(update.start_date)}`}
          {' · '}{update.status === 'ongoing' ? 'Rolling out' : 'Completed'}
          {update.revision > 1 ? ` · revised by Google (${update.revision} versions)` : ''}
        </span>
        {a?.headline?.clicks && a.outcome !== 'pending' && a.outcome !== 'not_applicable' && a.outcome !== 'insufficient_data' && (
          <span className="block text-sm tabular-nums text-primary">Clicks {changeLabel('clicks', a.headline.clicks)} · Impressions {changeLabel('impressions', a.headline.impressions)}</span>
        )}
        <span className="block text-xs text-muted">{a?.detail ?? overlapText(update, range)}</span>
        {a && a.update_revision < update.revision && <span className="block text-xs text-secondary">{REVISED_SINCE}</span>}
      </button>
    </li>
  );
}

/** Google's announcements, newest first, filtered by type and rollout status (the filters are in the URL). */
export function UpdateTimeline({ view, list }: { view: SeoView; list: UpdateList }) {
  const { utype, ustatus } = view.search;
  const shown = list.updates.filter((update) => (utype === 'all' || kindGroup(update.kind) === utype)
    && (ustatus === 'all' || update.status === ustatus));
  return (
    <Panel title="Update timeline" label={<span className="text-xs text-muted">{list.updates.length} official updates and incidents</span>}>
      <div className="flex flex-wrap items-center gap-3">
        <Segmented label="Update type" value={utype} onChange={(next) => view.update({ utype: next })}
          options={UPDATE_TYPES.map((id) => ({ id, label: TYPE_FILTER_LABELS[id] }))} />
        <Segmented label="Rollout status" value={ustatus} onChange={(next) => view.update({ ustatus: next })}
          options={UPDATE_STATUSES.map((id) => ({ id, label: STATUS_LABELS[id] }))} />
      </div>
      {list.updates.length === 0 ? (
        <EmptyState icon={<CalendarX className="h-5 w-5" aria-hidden="true" />} title="No official updates stored yet"
          description="Asimply reads Google's Search Status Dashboard every 3 hours. Updates appear here after the first successful check." />
      ) : shown.length === 0 ? (
        <EmptyState icon={<CalendarX className="h-5 w-5" aria-hidden="true" />} title="No update matches these filters"
          description="Choose another type or rollout status." />
      ) : (
        <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line" aria-label="Official updates">
          {shown.map((update) => <UpdateRow key={update.id} update={update} range={list.data_range} onOpen={() => view.update({ update: update.id, area: null })} />)}
        </ul>
      )}
    </Panel>
  );
}
