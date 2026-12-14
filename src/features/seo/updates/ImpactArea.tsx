import { MetricStrip } from '@/src/components/shared/Metrics';
import type { MetricResult, UpdateDetail } from '@/src/lib/api/updatesSchemas';
import { DetailSection } from '@/src/features/audit/components/primitives';
import type { SeoView } from '../view';
import { formatDay, formatRange } from '../dateRange';
import { formatCount } from '../format';
import { MeasuredLabel, MetricTile } from '../components/primitives';
import { changeLabel, deltaDirection, formatValue, HEADLINE_LABELS, type HeadlineMetric, percent } from './format';
import { Contributors } from './Contributors';
import { LazyImpactChart } from './LazyImpactChart';

const METRICS: HeadlineMetric[] = ['clicks', 'impressions', 'ctr', 'position'];

function materialText(row: MetricResult | undefined): string {
  if (!row) return '';
  if (!row.eligible) return 'Below the volume minimums';
  const days = `consistent on ${row.daysConsistent ?? 0} days (${row.daysRequired ?? '—'} needed)`;
  return row.material ? `Material · ${days}` : `Not material · ${days}`;
}

/** The measured comparison: equal, weekday-matched windows before and after the rollout, the daily series and what moved. */
export function ImpactArea({ view, detail }: { view: SeoView; detail: UpdateDetail }) {
  const a = detail.assessment;
  if (!a) {
    return <p className="text-sm text-secondary">No assessment yet. It runs after each Search Console synchronization, or an editor can re-assess from the timeline.</p>;
  }
  const r = a.result;
  const headline = r.headline ?? null;
  const preliminary = a.outcome === 'pending';
  return (
    <div className="space-y-8">
      <section className="space-y-2" aria-label="Result">
        <p className="text-sm text-primary">{a.detail}</p>
        {a.baseline_start && a.baseline_end && a.post_start && a.post_end && (
          <p className="text-xs text-secondary">
            {preliminary ? 'Preliminary: latest' : 'After'} {formatRange(a.post_start, a.post_end)} against before {formatRange(a.baseline_start, a.baseline_end)}
            {' '}({a.window_days} days each, same weekdays) · final data through {a.data_through ? formatDay(a.data_through) : '—'} · rules {a.engine_version}
          </p>
        )}
        <MeasuredLabel />
      </section>
      {headline && (
        <MetricStrip label="Before and after the update">
          {METRICS.map((metric) => {
            const change = headline[metric];
            const row = r.metrics?.find((item) => item.metric === metric);
            return (
              <MetricTile key={metric} label={HEADLINE_LABELS[metric]} value={formatValue(metric, change?.current)}
                detail={`Before ${formatValue(metric, change?.previous)}${preliminary ? '' : ` · ${materialText(row)}`}`}
                delta={{ text: changeLabel(metric, change), direction: deltaDirection(metric, change), label: `change against the ${a.window_days}-day baseline` }} />
            );
          })}
        </MetricStrip>
      )}
      {(r.unavailable_days ?? 0) > 0 && (
        <p className="text-sm text-secondary">{r.unavailable_days} day(s) in the compared windows were not collected, so no classification is made. Missing days are never counted as zero.</p>
      )}
      {r.daily && r.daily.length > 0 && (
        <DetailSection title="Daily Search Console data">
          <LazyImpactChart daily={r.daily} />
          {r.rollout && (
            <p className="text-xs text-secondary">
              During the rollout ({formatRange(r.rollout.start, r.rollout.end)}, {r.rollout.days_with_data} days with data): {formatCount(r.rollout.clicks_per_day)} clicks
              and {formatCount(r.rollout.impressions_per_day)} impressions a day, against {formatCount(r.rollout.baseline_clicks_per_day)} and
              {' '}{formatCount(r.rollout.baseline_impressions_per_day)} before it. Rollout days are excluded from the comparison.
            </p>
          )}
        </DetailSection>
      )}
      {!preliminary && r.contributors && <Contributors view={view} result={r} />}
      <DetailSection title="Context">
        <ul className="list-disc space-y-1 pl-5 text-sm text-secondary">
          {(r.overlapping ?? []).length > 0 ? (r.overlapping ?? []).map((o) => (
            <li key={o.id}><button type="button" className="text-accent hover:underline" onClick={() => view.update({ update: o.id, area: null })}>{o.title}</button>
              {' '}overlaps the {o.during.join(', ')} period; its effect cannot be separated.</li>
          )) : <li>No other official update overlaps the compared period.</li>}
          {r.seasonality && (r.seasonality.available
            ? <li>A year earlier, the same windows ({formatRange(r.seasonality.baseline.start, r.seasonality.post.end)}) changed clicks by {percent(r.seasonality.clicks_relative)} and impressions by {percent(r.seasonality.impressions_relative)}.</li>
            : <li>Seasonality cannot be checked: no data for the same windows a year earlier.</li>)}
          {r.progress?.comparison?.clicks && <li>Latest {r.progress.days} days ({formatRange(r.progress.window.start, r.progress.window.end)}) against the baseline: clicks {changeLabel('clicks', r.progress.comparison.clicks)}. {r.progress.note}</li>}
        </ul>
      </DetailSection>
      <DetailSection title="Method and limitations">
        {r.method && <p className="text-sm text-secondary">{r.method}</p>}
        {(r.limitations ?? []).length > 0 && <ul className="list-disc space-y-1 pl-5 text-sm text-secondary">{(r.limitations ?? []).map((item) => <li key={item}>{item}</li>)}</ul>}
      </DetailSection>
    </div>
  );
}
