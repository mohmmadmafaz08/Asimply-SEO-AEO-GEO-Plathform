import type { SeoPerformance, SeoTotals } from '@/src/lib/api/seoSchemas';
import { delta, formatCount, formatCtr, formatPosition } from '../format';
import { MetricStrip } from '@/src/components/shared/Metrics';
import { CoverageNote, MetricTile } from './primitives';

const ctrOf = (totals: SeoTotals) => totals.ctr ?? (totals.clicks !== null && totals.impressions ? totals.clicks / totals.impressions : null);

/** Property totals for the range. A comparison is shown only for a previous period that was actually collected. */
export function KpiTiles({ performance }: { performance: SeoPerformance }) {
  const { current } = performance;
  const previous = performance.previous && performance.previous.days_fetched > 0 ? performance.previous : null;
  const partialPrevious = previous && previous.days_fetched < previous.days_in_range
    ? `Previous period: ${previous.days_fetched} of ${previous.days_in_range} days collected` : undefined;
  const compareRequested = performance.previous !== null;
  const noPrevious = compareRequested && !previous ? 'Previous period not collected' : undefined;
  const detail = partialPrevious ?? noPrevious;
  return (
    <div className="space-y-2">
      <MetricStrip>
        <MetricTile label="Clicks" value={formatCount(current.clicks)} delta={compareRequested ? delta(current.clicks, previous?.clicks, 'count') : undefined}
          detail={detail} />
        <MetricTile label="Impressions" value={formatCount(current.impressions)} hint="How often the site appeared in Google results. Not search volume."
          delta={compareRequested ? delta(current.impressions, previous?.impressions, 'count') : undefined} detail={detail} />
        <MetricTile label="CTR" value={formatCtr(ctrOf(current))} hint="Clicks ÷ impressions over the range."
          delta={compareRequested ? delta(ctrOf(current), previous ? ctrOf(previous) : null, 'ctr') : undefined} detail={detail} />
        <MetricTile label="Average position" value={formatPosition(current.position)}
          hint="Impression-weighted average position; lower is better. Not a live ranking."
          delta={compareRequested ? delta(current.position, previous?.position, 'position') : undefined} detail={detail} />
      </MetricStrip>
      <CoverageNote coverage={{ days_in_range: current.days_in_range, days_fetched: current.days_fetched, days_truncated: 0 }} />
    </div>
  );
}
