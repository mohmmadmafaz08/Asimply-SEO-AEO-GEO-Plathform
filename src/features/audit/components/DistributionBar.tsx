import { Link } from 'react-router-dom';
import { cn } from '@/src/lib/utils';
import type { Distribution, Segment, Tone } from '../overviewModel';

const TONE: Record<Tone, string> = {
  success: 'bg-[var(--success)]',
  low: 'bg-[var(--low)]',
  medium: 'bg-[var(--medium)]',
  critical: 'bg-[var(--critical)]',
  muted: 'bg-[var(--text-muted)]',
};

/** unit: singular and plural noun for the total. hrefFor: where a row opens (the filtered list), or null for plain text. */
type Props = { label: string; distribution: Distribution; unit: [string, string]; emptyText: string; hrefFor?: (key: string) => string | null };

function Row({ segment, href }: { segment: Segment; href: string | null }) {
  const content = (
    <>
      <span className="flex min-w-0 items-center gap-1.5 text-[var(--text-secondary)]">
        <span aria-hidden="true" className={cn('h-2 w-2 shrink-0 rounded-full', TONE[segment.tone])} />
        <span className="truncate">{segment.label}</span>
      </span>
      <span className="tabular-nums font-medium text-[var(--text-primary)]">{segment.count}</span>
    </>
  );
  const layout = 'flex items-center justify-between gap-2';
  if (!href) return <li className={layout}>{content}</li>;
  return (
    <li>
      <Link to={href} className={cn(layout, '-mx-1 rounded-[4px] px-1 hover:bg-[var(--surface-subtle)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--accent)]')}>
        {content}
      </Link>
    </li>
  );
}

/**
 * One stacked bar of exact server counts. The bar is decorative (aria-hidden); the labelled list below carries every
 * count, so colour never carries meaning alone. Segment widths are shares of the listed total.
 */
export function DistributionBar({ label, distribution, unit, emptyText, hrefFor }: Props) {
  const { segments, total } = distribution;
  return (
    <section aria-label={label} className="space-y-2">
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="text-[13px] font-medium text-[var(--text-primary)]">{label}</h3>
        <span className="text-[12px] tabular-nums text-[var(--text-secondary)]">{total.toLocaleString('en')} {total === 1 ? unit[0] : unit[1]}</span>
      </div>
      {total === 0 ? (
        <p className="text-[12px] text-[var(--text-secondary)]">{emptyText}</p>
      ) : (
        <>
          <div className="flex h-2.5 w-full gap-[2px] overflow-hidden rounded-[4px]" aria-hidden="true">
            {segments.map((segment) => (
              <div key={segment.key} title={`${segment.label}: ${segment.count}`}
                className={cn('h-full min-w-[3px] first:rounded-l-[4px] last:rounded-r-[4px]', TONE[segment.tone])}
                style={{ width: `${(segment.count / total) * 100}%` }} />
            ))}
          </div>
          <ul className="grid gap-x-4 gap-y-1 text-[12px] sm:grid-cols-2">
            {segments.map((segment) => <Row key={segment.key} segment={segment} href={hrefFor?.(segment.key) ?? null} />)}
          </ul>
        </>
      )}
    </section>
  );
}

/** The reason a distribution was not collected by this analysis (not a zero). */
export function Unavailable({ label, reason }: { label: string; reason: string }) {
  return (
    <section aria-label={label} className="space-y-1">
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="text-[13px] font-medium text-[var(--text-primary)]">{label}</h3>
        <span className="text-[12px] text-[var(--text-secondary)]">Not available</span>
      </div>
      <p className="text-[12px] text-[var(--text-secondary)]">{reason}</p>
    </section>
  );
}
