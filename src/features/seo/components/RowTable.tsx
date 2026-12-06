import type { ReactNode } from 'react';
import type { SeoMetrics, SeoPreviousMetrics, SeoRowItem } from '@/src/lib/api/seoSchemas';
import { delta, formatCount, formatCtr, formatPosition } from '../format';
import { DeltaText } from './primitives';

const NUM = 'px-3 py-2.5 text-right tabular-nums';
const OPEN = 'text-left hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] rounded-[4px]';

/** The comparison value only when the previous period was observed; otherwise "—" with an explanation. */
export function clicksChange(current: SeoMetrics | null, previous: SeoPreviousMetrics | SeoMetrics | null) {
  return delta(current?.clicks, previous && ('observed' in previous ? previous.observed !== false : true) ? previous.clicks : null, 'count');
}

type Props = {
  items: SeoRowItem[];
  keyLabel: string;
  caption: string;
  comparing: boolean;
  renderKey?: (item: SeoRowItem) => ReactNode;
  onOpen?: (item: SeoRowItem) => void;
  action?: (item: SeoRowItem) => ReactNode;
};

/** Measured Search Console rows: a table from 1024 px, cards below. Metrics that were not available read "—". */
export function RowTable({ items, keyLabel, caption, comparing, renderKey, onOpen, action }: Props) {
  const label = (item: SeoRowItem) => renderKey?.(item) ?? item.key;
  const key = (item: SeoRowItem) => onOpen
    ? <button type="button" className={`${OPEN} break-words text-[var(--text-primary)]`} onClick={() => onOpen(item)}>{label(item)}</button>
    : <span className="break-words text-[var(--text-primary)]">{label(item)}</span>;
  return (
    <>
      {/* relative: absolutely positioned screen-reader text in cells stays inside this scroll container. */}
      <div className="relative hidden overflow-x-auto rounded-[8px] border border-[var(--border)] lg:block">
        <table className="w-full min-w-[760px] table-fixed text-left text-[13px]">
          <caption className="sr-only">{caption}</caption>
          <thead className="bg-[var(--surface-subtle)] text-[12px] text-[var(--text-secondary)]">
            <tr>
              <th scope="col" className="px-3 py-2 font-medium">{keyLabel}</th>
              <th scope="col" className="w-[92px] px-3 py-2 text-right font-medium">Clicks</th>
              <th scope="col" className="w-[110px] px-3 py-2 text-right font-medium">Impressions</th>
              <th scope="col" className="w-[72px] px-3 py-2 text-right font-medium">CTR</th>
              <th scope="col" className="w-[96px] px-3 py-2 text-right font-medium"><abbr title="Impression-weighted average position; lower is better" className="no-underline">Avg. position</abbr></th>
              {comparing && <th scope="col" className="w-[120px] px-3 py-2 text-right font-medium">Clicks change</th>}
              {action && <th scope="col" className="w-[96px] px-3 py-2 font-medium"><span className="sr-only">Actions</span></th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border)]">
            {items.map((item) => (
              <tr key={item.key_hash} className="hover:bg-[var(--surface-subtle)]">
                <td className="px-3 py-2.5">{key(item)}</td>
                <td className={NUM}>{formatCount(item.current.clicks)}</td>
                <td className={NUM}>{formatCount(item.current.impressions)}</td>
                <td className={NUM}>{formatCtr(item.current.ctr)}</td>
                <td className={NUM}>{formatPosition(item.current.position)}</td>
                {comparing && <td className={NUM}><DeltaText value={clicksChange(item.current, item.previous)} /></td>}
                {action && <td className="px-3 py-2">{action(item)}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="space-y-2 lg:hidden" aria-label={caption}>
        {items.map((item) => (
          <li key={item.key_hash} className="space-y-2 rounded-[8px] border border-[var(--border)] p-3">
            <div className="flex items-start justify-between gap-2 text-[13px]">{key(item)}{action?.(item)}</div>
            <dl className="grid grid-cols-2 gap-2 text-[12px] sm:grid-cols-4">
              <Stat label="Clicks" value={formatCount(item.current.clicks)} />
              <Stat label="Impressions" value={formatCount(item.current.impressions)} />
              <Stat label="CTR" value={formatCtr(item.current.ctr)} />
              <Stat label="Avg. position" value={formatPosition(item.current.position)} />
              {comparing && <div className="col-span-2"><dt className="text-[var(--text-secondary)]">Clicks change</dt><dd><DeltaText value={clicksChange(item.current, item.previous)} /></dd></div>}
            </dl>
          </li>
        ))}
      </ul>
    </>
  );
}

export function Stat({ label, value }: { label: string; value: ReactNode }) {
  return <div><dt className="text-[var(--text-secondary)]">{label}</dt><dd className="tabular-nums text-[var(--text-primary)]">{value}</dd></div>;
}
