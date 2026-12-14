import { useState } from 'react';
import { CartesianGrid, Line, LineChart, ReferenceArea, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { DailyPoint } from '@/src/lib/api/updatesSchemas';
import { formatDay, formatShortDay } from '../dateRange';
import { formatCount, formatCtr } from '../format';
import { Segmented, ToggleChip } from '../components/primitives';
import { formatValue, HEADLINE_LABELS, type HeadlineMetric } from './format';

// One metric per chart (never two y-scales). The compared windows are shaded bands named in the legend and the table,
// so the phase never depends on colour alone. Days not collected are gaps, never zeros. Position uses a reversed axis.

const PHASE_LABELS = { baseline: 'Before (baseline)', rollout: 'Rollout', between: 'Between', post: 'After' } as const;
const METRICS = (Object.keys(HEADLINE_LABELS) as HeadlineMetric[]).map((id) => ({ id, label: HEADLINE_LABELS[id] }));

function span(daily: DailyPoint[], phase: DailyPoint['phase']) {
  const days = daily.filter((day) => day.phase === phase);
  return days.length ? { start: days[0].date, end: days[days.length - 1].date } : null;
}

function ChartTooltip({ active, payload, metric }: { active?: boolean; payload?: { payload: DailyPoint }[]; metric: HeadlineMetric }) {
  const point = payload?.[0]?.payload;
  if (!active || !point) return null;
  return (
    <div className="rounded-md border border-line bg-raised px-3 py-2 text-xs shadow-md">
      <p className="text-secondary">{formatDay(point.date)} · {PHASE_LABELS[point.phase]}</p>
      <p className="font-medium tabular-nums text-primary">{HEADLINE_LABELS[metric]}: {formatValue(metric, point[metric])}</p>
    </div>
  );
}

export function ImpactChart({ daily }: { daily: DailyPoint[] }) {
  const [metric, setMetric] = useState<HeadlineMetric>('clicks');
  const [table, setTable] = useState(false);
  const bands = (['baseline', 'rollout', 'post'] as const).map((phase) => ({ phase, range: span(daily, phase) }));
  return (
    <figure className="space-y-3" aria-label={`${HEADLINE_LABELS[metric]} by day around the update`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Segmented label="Metric shown" options={METRICS} value={metric} onChange={setMetric} />
        <ToggleChip pressed={table} onClick={() => setTable(!table)}>Table view</ToggleChip>
      </div>
      <ul className="flex flex-wrap gap-4 text-xs text-secondary" aria-label="Legend">
        <li className="flex items-center gap-1.5"><span aria-hidden="true" className="h-3 w-4 rounded-sm border border-line bg-subtle" />Before and after (compared)</li>
        <li className="flex items-center gap-1.5"><span aria-hidden="true" className="h-3 w-4 rounded-sm bg-track" />Rollout (excluded)</li>
      </ul>
      {table ? (
        <div className="max-h-[300px] overflow-auto rounded-lg border border-line">
          <table className="w-full text-xs">
            <caption className="sr-only">{HEADLINE_LABELS[metric]} by day and phase</caption>
            <thead className="sticky top-0 bg-subtle text-left text-secondary">
              <tr><th scope="col" className="px-3 py-2 font-medium">Date</th><th scope="col" className="px-3 py-2 font-medium">Phase</th>
                <th scope="col" className="px-3 py-2 text-right font-medium">{HEADLINE_LABELS[metric]}</th></tr>
            </thead>
            <tbody>
              {daily.map((day) => (
                <tr key={day.date} className="border-t border-line">
                  <td className="px-3 py-1.5">{formatDay(day.date)}</td><td className="px-3 py-1.5 text-secondary">{PHASE_LABELS[day.phase]}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums">{day[metric] === null ? 'Not collected' : formatValue(metric, day[metric])}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="h-[240px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={daily} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
              <CartesianGrid vertical={false} stroke="var(--color-chart-grid)" />
              {bands.map(({ phase, range }) => range && (
                <ReferenceArea key={phase} x1={range.start} x2={range.end} ifOverflow="extendDomain" strokeOpacity={0}
                  fill={phase === 'rollout' ? 'var(--color-chart-grid)' : 'var(--color-chart-previous)'} fillOpacity={phase === 'rollout' ? 0.9 : 0.08}
                  label={{ value: PHASE_LABELS[phase], position: 'insideTop', fontSize: 11, fill: 'var(--color-text-muted)' }} />
              ))}
              <XAxis dataKey="date" tickFormatter={formatShortDay} tick={{ fontSize: 11, fill: 'var(--color-text-muted)' }} tickLine={false}
                axisLine={{ stroke: 'var(--color-chart-grid)' }} minTickGap={24} />
              <YAxis reversed={metric === 'position'} width={48} tick={{ fontSize: 11, fill: 'var(--color-text-muted)' }} tickLine={false} axisLine={false}
                allowDecimals={metric !== 'clicks' && metric !== 'impressions'} domain={metric === 'position' ? [1, 'auto'] : [0, 'auto']}
                tickFormatter={(value: number) => (metric === 'ctr' ? formatCtr(value) : formatCount(value, true))} />
              <Tooltip content={<ChartTooltip metric={metric} />} cursor={{ stroke: 'var(--color-border-emphasized)' }} />
              <Line type="monotone" dataKey={metric} stroke="var(--color-chart-1)" strokeWidth={2} dot={false} connectNulls={false}
                activeDot={{ r: 4, strokeWidth: 2, stroke: 'var(--color-background-surface)' }} isAnimationActive={false} name={HEADLINE_LABELS[metric]} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}
      <figcaption className="text-xs text-muted">
        Measured Search Console data for this property. {metric === 'position' ? 'Average position is impression-weighted; lower is better and the axis is reversed. ' : ''}
        Gaps are days that have not been collected.
      </figcaption>
    </figure>
  );
}
