import { MetricStrip } from '@/src/components/shared/Metrics';
import type { EventDetail } from '@/src/lib/api/monitoringSchemas';
import { DetailSection } from '@/src/features/audit/components/primitives';
import { formatDay, formatRange, formatShortDay } from '../../dateRange';
import { MetricTile } from '../../components/primitives';
import { changeAmount, formatMetricValue, METRIC_LABELS, PERSISTENCE_TEXT } from '../format';

type Event = EventDetail['event'];

const WEEKDAY = new Intl.DateTimeFormat('en', { weekday: 'short', timeZone: 'UTC' });
const weekday = (date: string) => WEEKDAY.format(new Date(`${date}T00:00:00Z`));

/** Each day of the current week next to the same weekday of the baseline week: how consistent the change was. */
function DailyTable({ event }: { event: Event }) {
  const daily = event.evidence.daily;
  if (!daily || daily.current.length === 0) return null;
  return (
    <div className="overflow-x-auto rounded-lg border border-line">
      <table className="w-full text-xs">
        <caption className="sr-only">{METRIC_LABELS[event.metric]} per day, compared with the same weekday a week earlier</caption>
        <thead className="bg-subtle text-left text-muted">
          <tr><th scope="col" className="px-3 py-2 font-medium">Day</th><th scope="col" className="px-3 py-2 font-medium">Baseline day</th>
            <th scope="col" className="px-3 py-2 text-right font-medium">Baseline</th><th scope="col" className="px-3 py-2 text-right font-medium">Current</th></tr>
        </thead>
        <tbody className="divide-y divide-line tabular-nums">
          {daily.current.map((day, index) => {
            const base = daily.baseline[index];
            return (
              <tr key={day.date}>
                <th scope="row" className="px-3 py-1.5 text-left font-normal text-primary">{weekday(day.date)} {formatShortDay(day.date)}</th>
                <td className="px-3 py-1.5 text-secondary">{base ? formatShortDay(base.date) : '—'}</td>
                <td className="px-3 py-1.5 text-right text-secondary">{formatMetricValue(event.metric, base?.value)}</td>
                <td className="px-3 py-1.5 text-right text-primary">{formatMetricValue(event.metric, day.value)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** What changed, by how much, against which baseline, and why it counts as an alert of this severity. */
export function EventFigures({ event }: { event: Event }) {
  const sustained = event.evidence.sustained;
  return (
    <>
      <MetricStrip>
        <MetricTile label="Baseline week" value={formatMetricValue(event.metric, event.previous_value)} detail={formatRange(event.baseline_start, event.baseline_end)} />
        <MetricTile label="Current week" value={formatMetricValue(event.metric, event.current_value)} detail={formatRange(event.current_start, event.current_end)} />
        <MetricTile label="Change" value={changeAmount(event)} detail={METRIC_LABELS[event.metric]} />
        <MetricTile label="Days consistent" value={`${event.days_consistent} of 7`} detail="vs the same weekday" />
      </MetricStrip>
      <DetailSection title="How it was detected">
        <ul className="list-disc space-y-1 pl-5 text-sm text-secondary">
          {event.evidence.rule && <li>{event.evidence.rule}</li>}
          {event.evidence.baseline && <li>{event.evidence.baseline}</li>}
          <li>{event.severity_basis}</li>
          <li>
            {PERSISTENCE_TEXT[event.persistence]}.
            {sustained && ` Over 28 days (${formatRange(sustained.current_start, sustained.current_end)} vs ${formatRange(sustained.baseline_start, sustained.baseline_end)})`
              + (sustained.holds ? ' the change holds as well.' : ' the change does not meet the rule.')}
          </li>
          <li>Final data through {formatDay(event.data_as_of)}. Rules {event.rule_version}; detected in {event.occurrences} evaluation{event.occurrences === 1 ? '' : 's'} with new data.</li>
        </ul>
        <DailyTable event={event} />
      </DetailSection>
    </>
  );
}
