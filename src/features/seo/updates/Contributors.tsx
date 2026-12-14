import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { AssessmentResult, Contributor } from '@/src/lib/api/updatesSchemas';
import { DetailSection } from '@/src/features/audit/components/primitives';
import type { SeoView } from '../view';
import { formatCount, formatPosition } from '../format';
import { Segmented } from '../components/primitives';
import { percent } from './format';

type Dimension = 'pages' | 'queries' | 'devices' | 'countries' | 'keywords';
const LABELS: Record<Dimension, string> = { pages: 'Pages', queries: 'Queries', devices: 'Devices', countries: 'Countries', keywords: 'Saved keywords' };
const DIGEST = /^[0-9a-f]{64}$/;

function Name({ view, dimension, row }: { view: SeoView; dimension: Dimension; row: Contributor }) {
  const label = row.label ?? '(not available)';
  if (dimension === 'pages' && row.page_key && DIGEST.test(row.page_key)) return <Link className="break-all text-accent hover:underline" to={view.href('pages', { page: row.page_key })}>{label}</Link>;
  if (dimension === 'queries' && row.key && DIGEST.test(row.key)) return <Link className="break-words text-accent hover:underline" to={view.href('keywords', { query: row.key })}>{label}</Link>;
  return <span className="break-words">{label}</span>;
}

function Table({ view, dimension, rows }: { view: SeoView; dimension: Dimension; rows: Contributor[] }) {
  if (rows.length === 0) return <p className="text-sm text-secondary">No {LABELS[dimension].toLowerCase()} with data in both windows.</p>;
  return (
    <div className="overflow-x-auto rounded-lg border border-line">
      <table className="w-full text-xs">
        <caption className="sr-only">{LABELS[dimension]} with the largest click changes, after against before the update</caption>
        <thead className="bg-subtle text-left text-muted">
          <tr>
            <th scope="col" className="px-3 py-2 font-medium">{LABELS[dimension].replace(/s$/, '')}</th>
            <th scope="col" className="px-3 py-2 text-right font-medium">Clicks before → after</th>
            <th scope="col" className="px-3 py-2 text-right font-medium">Change</th>
            <th scope="col" className="px-3 py-2 text-right font-medium">Impressions before → after</th>
            <th scope="col" className="px-3 py-2 text-right font-medium">Position</th>
            <th scope="col" className="px-3 py-2 font-medium">Material</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line tabular-nums">
          {rows.map((row, index) => (
            <tr key={`${row.key ?? row.label}-${index}`}>
              <th scope="row" className="max-w-[320px] px-3 py-1.5 text-left font-normal text-primary"><Name view={view} dimension={dimension} row={row} /></th>
              <td className="px-3 py-1.5 text-right text-secondary">{formatCount(row.previous.clicks)} → {formatCount(row.current.clicks)}</td>
              <td className="px-3 py-1.5 text-right text-primary">{percent(row.clicks_relative)}</td>
              <td className="px-3 py-1.5 text-right text-secondary">{formatCount(row.previous.impressions)} → {formatCount(row.current.impressions)}</td>
              <td className="px-3 py-1.5 text-right text-secondary">{formatPosition(row.previous.position)} → {formatPosition(row.current.position)}</td>
              <td className="px-3 py-1.5 text-secondary">{row.material ? (row.side === 'decline' ? 'Lost clicks' : 'Gained clicks') : '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Where the change happened: the rows with the largest click changes in each dimension (Search Console, masked). */
export function Contributors({ view, result }: { view: SeoView; result: AssessmentResult }) {
  const [dimension, setDimension] = useState<Dimension>('pages');
  const c = result.contributors ?? { pages: [], queries: [], devices: [], countries: [] };
  const keywords: Contributor[] = (result.keywords ?? []).map((k) => {
    const before = k.previous.clicks ?? 0;
    const after = k.current.clicks ?? 0;
    return { side: after < before ? 'decline' : 'improvement', label: k.keyword, key: k.key, page_key: null, current: k.current, previous: k.previous,
      material: false, clicks_change: after - before, clicks_relative: before > 0 ? (after - before) / before : null };
  });
  const rows = dimension === 'keywords' ? keywords : c[dimension];
  const truncated = Object.values(result.coverage ?? {}).some((value) => (value?.days_truncated ?? 0) > 0);
  return (
    <DetailSection title="Where it changed">
      <Segmented label="Breakdown" value={dimension} onChange={setDimension}
        options={(Object.keys(LABELS) as Dimension[]).map((id) => ({ id, label: LABELS[id] }))} />
      <Table view={view} dimension={dimension} rows={rows} />
      <p className="text-xs text-muted">
        {dimension === 'keywords' ? 'Saved keywords are not classified; their figures are shown for reference.'
          : 'Material: the row passed the same volume minimums and change threshold as the site. Pages open in the Pages view, queries in Keywords.'}
        {truncated ? ' Search Console capped rows on some days, so these lists may be incomplete.' : ''}
      </p>
    </DetailSection>
  );
}
