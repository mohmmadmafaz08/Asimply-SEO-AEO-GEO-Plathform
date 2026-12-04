import type { ReactNode } from 'react';
import { ExternalLink } from 'lucide-react';
import { Button } from '@/src/components/ui/button';
import type { FindingAttribution, FindingCategory, FindingSeverity, Snapshot } from '@/src/lib/api/auditSchemas';
import { cn } from '@/src/lib/utils';
import { ATTRIBUTION_LABELS, CATEGORY_LABELS, pageCount, SEVERITY_LABELS } from '../model';

const SEVERITY_SWATCH: Record<FindingSeverity, string> = {
  critical: 'bg-[var(--critical)]',
  high: 'bg-[var(--high)]',
  medium: 'bg-[var(--medium)]',
  low: 'bg-[var(--low)]',
};

/** Severity as text with a colour swatch. The label, not the colour, carries the meaning. */
export function SeverityPill({ severity }: { severity: FindingSeverity }) {
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5 rounded-[4px] border border-[var(--border)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--text-primary)]">
      <span aria-hidden="true" className={cn('h-2 w-2 rounded-full', SEVERITY_SWATCH[severity])} />
      {SEVERITY_LABELS[severity]}
    </span>
  );
}

export function severitySwatchClass(severity: FindingSeverity): string {
  return SEVERITY_SWATCH[severity];
}

export function CategoryText({ category }: { category: FindingCategory }) {
  return <span className="text-[var(--text-secondary)]">{CATEGORY_LABELS[category]}</span>;
}

/** A display URL with a part replaced by *** (or cut at its display limit, …) is not the real address: opening it would lead somewhere else. */
export const isMaskedUrl = (url: string) => url.includes('***') || url.endsWith('…');

const MASKED_NOTE = 'Parts of this address are masked (***) or shortened, so it is shown as text, not as a link.';

/**
 * Links to a stored page URL. Only http(s) URLs without a masked part become links (M4.7 decision 4);
 * anything else is shown as text.
 */
export function PageUrl({ url, className }: { url: string; className?: string }) {
  if (!/^https?:\/\//i.test(url) || isMaskedUrl(url)) {
    const masked = isMaskedUrl(url);
    return (
      <span className={cn('break-all font-mono text-[12px]', className)} title={masked ? MASKED_NOTE : undefined}>
        {url}{masked && <span className="sr-only"> ({MASKED_NOTE})</span>}
      </span>
    );
  }
  return (
    <a href={url} target="_blank" rel="noreferrer noopener"
      className={cn('inline-flex max-w-full items-center gap-1 break-all font-mono text-[12px] text-[var(--accent)] hover:underline', className)}>
      <span className="min-w-0 break-all">{url}</span>
      <ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
      <span className="sr-only">(opens in a new tab)</span>
    </a>
  );
}

export function DetailSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2" aria-label={title}>
      <h3 className="text-[12px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]">{title}</h3>
      {children}
    </section>
  );
}

/** Marks a finding that is not about the website (rendering service, crawler policy, unknown cause). */
export function AttributionNote({ attribution }: { attribution: FindingAttribution }) {
  if (attribution === 'website') return null;
  return <span className="text-[12px] text-[var(--text-secondary)]">{ATTRIBUTION_LABELS[attribution]}</span>;
}

type PagerProps = {
  label: string;
  pageNumber: number;
  pageSize: number;
  total: number;
  hasMore: boolean;
  snapshot: Snapshot;
  onPrevious: () => void;
  onNext: () => void;
};

/**
 * Previous / Next over server pages. "Page n of m" only for a final snapshot: while a run is active the
 * total can change between requests, so only the current page number is shown.
 */
export function Pager({ label, pageNumber, pageSize, total, hasMore, snapshot, onPrevious, onNext }: PagerProps) {
  const pages = pageCount(total, pageSize, snapshot);
  if (pageNumber === 1 && !hasMore) return null;
  return (
    <nav className="flex items-center justify-between text-[12px]" aria-label={label}>
      <Button size="sm" variant="outline" disabled={pageNumber <= 1} onClick={onPrevious}>Previous</Button>
      <span className="text-[var(--text-secondary)]">{pages === null ? `Page ${pageNumber}` : `Page ${pageNumber} of ${pages}`}</span>
      <Button size="sm" variant="outline" disabled={!hasMore} onClick={onNext}>Next</Button>
    </nav>
  );
}

export function DetailRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-0.5 py-1.5 text-[13px] sm:grid-cols-[150px_minmax(0,1fr)] sm:gap-3">
      <dt className="text-[var(--text-secondary)]">{label}</dt>
      <dd className="min-w-0 break-words text-[var(--text-primary)]">{children}</dd>
    </div>
  );
}
