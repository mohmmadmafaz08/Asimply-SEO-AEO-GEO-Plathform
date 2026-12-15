import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { AssessmentResult, Contributor } from '@/src/lib/api/updatesSchemas';
import { DetailSection } from '@/src/features/audit/components/primitives';
import type { SeoView } from '../view';
import { formatCount } from '../format';
import { Segmented } from '../components/primitives';
import { changeLabel, formatValue, HEADLINE_LABELS, type HeadlineMetric } from './format';
import { type Dimension, DIMENSION_LABELS, dimensionRows, materialText, queryShare, rankRows, rowChange } from './contributorRows';

const DIGEST = /^[0-9a-f]{64}$/;
const METRICS: HeadlineMetric[] = ['clicks', 'impressions', 'ctr', 'position'];

function Name({ view, dimension, row }: { view: SeoView; dimension: Dimension; row: Contributor }) {
  const label = row.label ?? '(not available)';
  if (dimension === 'pages' && row.page_key && DIGEST.test(row.page_key)) return <Link className="break-all text-accent hover:underline" to={view.href('pages', { page: row.page_key })}>{label}</Link>;
  if ((dimension === 'queries' || dimension === 'keywords') && row.key && DIGEST.test(row.key)) return <Link className="break-words text-accent hover:underline" to={view.href('keywords', { query: row.key })}>{label}</Link>;
  return <span className="break-words">{label}</span>;
}

function Table({ view, dimension, rows, metric }: { view: SeoView; dimension: Dimension; rows: Contributor[]; metric: HeadlineMetric }) {
  if (rows.length === 0) return <p className="text-sm text-secondary">No {DIMENSION_LABELS[dimension].toLowerCase()} to compare in these windows.</p>;
  return (
    <div className="overflow-x-auto rounded-lg border border-line">
      <table className="w-full text-xs">
        <caption className="sr-only">{DIMENSION_LABELS[dimension]} with the largest {HEADLINE_LABELS[metric].toLowerCase()} changes, after against before the update</caption>
        <thead className="bg-subtle text-left text-muted">
          <tr>
            <th scope="col" className="px-3 py-2 font-medium">{DIMENSION_LABELS[dimension].replace(/ies$/, 'y').replace(/s$/, '')}</th>
            <th scope="col" className="whitespace-nowrap px-3 py-2 text-right font-medium">{HEADLINE_LABELS[metric]} before → after</th>
            <th scope="col" className="px-3 py-2 text-right font-medium">Change</th>
            <th scope="col" className="whitespace-nowrap px-3 py-2 text-right font-medium">{metric === 'clicks' ? 'Impressions' : 'Clicks'} before → after</th>
            <th scope="col" className="px-3 py-2 font-medium">Material change</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line tabular-nums">
          {rows.map((row, index) => {
            const other = metric === 'clicks' ? 'impressions' : 'clicks';
            return (
              <tr key={`${row.key ?? row.label}-${index}`}>
                <th scope="row" className="min-w-[160px] max-w-[320px] px-3 py-1.5 text-left font-normal text-primary"><Name view={view} dimension={dimension} row={row} /></th>
                <td className="whitespace-nowrap px-3 py-1.5 text-right text-secondary">{formatValue(metric, row.previous[metric])} → {formatValue(metric, row.current[metric])}</td>
                <td className="whitespace-nowrap px-3 py-1.5 text-right text-primary">{changeLabel(metric, rowChange(row, metric))}</td>
                <td className="whitespace-nowrap px-3 py-1.5 text-right text-secondary">{formatCount(row.previous[other])} → {formatCount(row.current[other])}</td>
                <td className="px-3 py-1.5 text-secondary">{materialText(row)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Where the change happened, ranked by the chosen metric (Search Console, masked). */
export function Contributors({ view, result }: { view: SeoView; result: AssessmentResult }) {
  const [dimension, setDimension] = useState<Dimension>('pages');
  const [metric, setMetric] = useState<HeadlineMetric>('clicks');
  const rows = rankRows(dimensionRows(result, dimension), metric);
  const truncated = Object.values(result.coverage ?? {}).some((value) => (value?.days_truncated ?? 0) > 0);
  const share = dimension === 'queries' ? queryShare(result) : null;
  return (
    <DetailSection title="Where it changed">
      <div className="flex flex-wrap items-center gap-3">
        <Segmented label="Breakdown" value={dimension} onChange={setDimension}
          options={(Object.keys(DIMENSION_LABELS) as Dimension[]).map((id) => ({ id, label: DIMENSION_LABELS[id] }))} />
        <Segmented label="Ranked by" value={metric} onChange={setMetric} options={METRICS.map((id) => ({ id, label: HEADLINE_LABELS[id] }))} />
      </div>
      <Table view={view} dimension={dimension} rows={rows} metric={metric} />
      <p className="text-xs text-muted">
        Material: the row passed the volume minimums, the relative threshold and the absolute floor, so a large percentage on a small number is not marked.
        {dimension === 'sections' ? ' Sections add up pages by the first part of their address.' : ''}
        {dimension === 'topics' ? ' Topics add up the saved keywords of each topic group.' : ''}
        {share ? ` ${share}` : ''}
        {truncated ? ' Search Console capped rows on some days, so these lists may be incomplete.' : ''}
      </p>
    </DetailSection>
  );
}