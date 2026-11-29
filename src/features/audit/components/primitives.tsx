import type { ReactNode } from 'react';
import { ExternalLink } from 'lucide-react';
import type { FindingCategory, FindingSeverity } from '@/src/lib/api/auditApi';
import { cn } from '@/src/lib/utils';
import { CATEGORY_LABELS, SEVERITY_LABELS } from '../model';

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

export function MetricTile({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) {
  return (
    <div className="rounded-[8px] border border-[var(--border)] bg-[var(--bg)] px-3.5 py-3">
      <dt className="text-[12px] text-[var(--text-muted)]">{label}</dt>
      <dd className="mt-1 text-[20px] font-semibold tabular-nums leading-7 text-[var(--text-primary)]">{value}</dd>
      {hint && <dd className="text-[11px] text-[var(--text-muted)]">{hint}</dd>}
    </div>
  );
}

/** Links to a stored page URL. Only http(s) URLs become links; anything else is shown as text. */
export function PageUrl({ url, className }: { url: string; className?: string }) {
  if (!/^https?:\/\//i.test(url)) return <span className={cn('break-all font-mono text-[12px]', className)}>{url}</span>;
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
      <h3 className="text-[12px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">{title}</h3>
      {children}
    </section>
  );
}

export function DetailRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-0.5 py-1.5 text-[13px] sm:grid-cols-[150px_minmax(0,1fr)] sm:gap-3">
      <dt className="text-[var(--text-muted)]">{label}</dt>
      <dd className="min-w-0 break-words text-[var(--text-primary)]">{children}</dd>
    </div>
  );
}
