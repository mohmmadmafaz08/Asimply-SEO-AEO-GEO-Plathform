import { useState } from 'react';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { SeoPerformance } from '@/src/lib/api/seoSchemas';
import { formatDay, formatShortDay } from '../dateRange';
import { formatCount, formatCtr, formatPosition } from '../format';
import { ToggleChip } from './primitives';

// One metric per chart (never two y-scales). The previous period is aligned by day offset and drawn dashed, so
// identity never depends on colour alone. Days that were not collected are gaps, not zeros. Position is plotted on a
// reversed axis because a lower position is better.

export type TrendMetric = 'clicks' | 'impressions' | 'ctr' | 'position';
const METRICS: { id: TrendMetric; label: string }[] = [
  { id: 'clicks', label: 'Clicks' }, { id: 'impressions', label: 'Impressions' }, { id: 'ctr', label: 'CTR' }, { id: 'position', label: 'Average position' },
];

type Point = { offset: number; date: string; previousDate: string | null; current: number | null; previous: number | null };

const ratio = (clicks: number | null, impressions: number | null) => (clicks !== null && impressions ? clicks / impressions : null);

export function trendPoints(series: SeoPerformance['series'], metric: TrendMetric): Point[] {
  return series.map((day) => ({
    offset: day.offset, date: day.date, previousDate: day.previous_date,
    current: metric === 'ctr' ? ratio(day.clicks, day.impressions) : metric === 'position' ? day.position : day[metric],
    previous: metric === 'ctr' ? ratio(day.previous_clicks, day.previous_impressions)
      : metric === 'position' ? day.previous_position : metric === 'clicks' ? day.previous_clicks : day.previous_impressions,
  }));
}

export const formatMetric = (metric: TrendMetric, value: number | null) =>
  metric === 'ctr' ? formatCtr(value) : metric === 'position' ? formatPosition(value) : formatCount(value);

function ChartTooltip({ active, payload, metric }: { active?: boolean; payload?: { payload: Point }[]; metric: TrendMetric }) {
  const point = payload?.[0]?.payload;
  if (!active || !point) return null;
  return (
    <div className="rounded-[6px] border border-[var(--border)] bg-[var(--surface-elevated)] px-2.5 py-2 text-[12px] shadow-md">
      <div className="flex items-center gap-2"><span aria-hidden="true" className="h-0.5 w-3 bg-[var(--chart-current)]" />
        <span className="text-[var(--text-secondary)]">{formatDay(point.date)}</span>
        <span className="ml-auto pl-3 font-medium tabular-nums text-[var(--text-primary)]">{formatMetric(metric, point.current)}</span></div>
      {point.previousDate && (
        <div className="mt-1 flex items-center gap-2"><span aria-hidden="true" className="h-0 w-3 border-t-2 border-dashed border-[var(--chart-previous)]" />
          <span className="text-[var(--text-secondary)]">{formatDay(point.previousDate)}</span>
          <span className="ml-auto pl-3 font-medium tabular-nums text-[var(--text-primary)]">{formatMetric(metric, point.previous)}</span></div>
      )}
    </div>
  );
}

export function TrendChart({ performance, initialMetric = 'clicks' }: { performance: SeoPerformance; initialMetric?: TrendMetric }) {
  const [metric, setMetric] = useState<TrendMetric>(initialMetric);
  const [table, setTable] = useState(false);
  const points = trendPoints(performance.series, metric);
  const comparing = performance.previous !== null;
  const label = METRICS.find((item) => item.id === metric)?.label ?? '';

  return (
    <figure className="space-y-3" aria-label={`${label} by day`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Metric shown">
          {METRICS.map((item) => <ToggleChip key={item.id} pressed={metric === item.id} onClick={() => setMetric(item.id)}>{item.label}</ToggleChip>)}
        </div>
        <ToggleChip pressed={table} onClick={() => setTable(!table)}>Table view</ToggleChip>
      </div>
      {comparing && (
        <ul className="flex flex-wrap gap-4 text-[12px] text-[var(--text-secondary)]" aria-label="Legend">
          <li className="flex items-center gap-1.5"><span aria-hidden="true" className="h-0.5 w-4 bg-[var(--chart-current)]" />Selected period</li>
          <li className="flex items-center gap-1.5"><span aria-hidden="true" className="w-4 border-t-2 border-dashed border-[var(--chart-previous)]" />Previous period</li>
        </ul>
      )}
      {table ? <TrendTable points={points} metric={metric} comparing={comparing} label={label} /> : (
        <div className="h-[240px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={points} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
              <CartesianGrid vertical={false} stroke="var(--chart-grid)" />
              <XAxis dataKey="date" tickFormatter={formatShortDay} tick={{ fontSize: 11, fill: 'var(--text-secondary)' }} tickLine={false}
                axisLine={{ stroke: 'var(--border)' }} minTickGap={24} />
              <YAxis reversed={metric === 'position'} width={48} tick={{ fontSize: 11, fill: 'var(--text-secondary)' }} tickLine={false} axisLine={false}
                allowDecimals={metric !== 'clicks' && metric !== 'impressions'} domain={metric === 'position' ? [1, 'auto'] : [0, 'auto']}
                tickFormatter={(value: number) => (metric === 'ctr' ? formatCtr(value) : formatCount(value, true))} />
              <Tooltip content={<ChartTooltip metric={metric} />} cursor={{ stroke: 'var(--border-strong)' }} />
              {comparing && <Line type="monotone" dataKey="previous" stroke="var(--chart-previous)" strokeWidth={2} strokeDasharray="5 4" dot={false}
                connectNulls={false} isAnimationActive={false} name="Previous period" />}
              <Line type="monotone" dataKey="current" stroke="var(--chart-current)" strokeWidth={2} dot={false} connectNulls={false}
                activeDot={{ r: 4, strokeWidth: 2, stroke: 'var(--bg)' }} isAnimationActive={false} name="Selected period" />
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}
      <figcaption className="text-[12px] text-[var(--text-secondary)]">
        {metric === 'position' ? 'Average position is weighted by impressions; lower is better and the axis is reversed. It is not a live ranking.'
          : metric === 'impressions' ? 'Impressions count how often the site appeared in Google results, not search volume.'
          : metric === 'ctr' ? 'CTR = clicks ÷ impressions for each day.' : 'Clicks from Google Search to this property.'}
        {' '}Gaps are days that have not been collected.
      </figcaption>
    </figure>
  );
}

function TrendTable({ points, metric, comparing, label }: { points: Point[]; metric: TrendMetric; comparing: boolean; label: string }) {
  return (
    <div className="max-h-[300px] overflow-auto rounded-[8px] border border-[var(--border)]">
      <table className="w-full text-[12px]">
        <caption className="sr-only">{label} by day</caption>
        <thead className="sticky top-0 bg-[var(--surface-subtle)] text-left text-[var(--text-secondary)]">
          <tr><th scope="col" className="px-3 py-2 font-medium">Date</th><th scope="col" className="px-3 py-2 text-right font-medium">{label}</th>
            {comparing && <><th scope="col" className="px-3 py-2 font-medium">Previous date</th><th scope="col" className="px-3 py-2 text-right font-medium">Previous</th></>}</tr>
        </thead>
        <tbody>
          {points.map((point) => (
            <tr key={point.offset} className="border-t border-[var(--border)]">
              <td className="px-3 py-1.5">{formatDay(point.date)}</td>
              <td className="px-3 py-1.5 text-right tabular-nums">{formatMetric(metric, point.current)}</td>
              {comparing && <><td className="px-3 py-1.5">{point.previousDate ? formatDay(point.previousDate) : '—'}</td>
                <td className="px-3 py-1.5 text-right tabular-nums">{formatMetric(metric, point.previous)}</td></>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
