import type { ReactNode } from 'react';
import { Info } from 'lucide-react';
import { Skeleton } from '@/src/components/ui/skeleton';
import { Button } from '@/src/components/ui/button';

export const ZERO_FINDINGS_MESSAGE = 'No issues were detected by the implemented homepage checks.';
export const ZERO_SITE_FINDINGS_MESSAGE = 'No issues were detected by the implemented checks on the crawled pages.';

/** Zero findings is a valid result for the checks that exist, not a statement of overall quality. */
export function ZeroFindings({ scope = 'homepage' }: { scope?: 'homepage' | 'site' }) {
  return (
    <div role="status" className="rounded-[8px] border border-[var(--border)] bg-[var(--surface-subtle)] p-4 text-[13px]">
      <p className="font-medium text-[var(--text-primary)]">{scope === 'site' ? ZERO_SITE_FINDINGS_MESSAGE : ZERO_FINDINGS_MESSAGE}</p>
      <p className="mt-1 text-[var(--text-secondary)]">
        {scope === 'site'
          ? 'This covers the checks that are currently implemented, on the pages this analysis crawled only. Pages it did not reach and other kinds of checks are not included.'
          : 'This covers the checks that are currently implemented (HTTP status, title, meta description, headings, internal links and text content) on the analysed pages only. Other pages and other kinds of checks are not included.'}
      </p>
    </div>
  );
}

/** An informational line (partial crawl, omitted findings, changing data). */
export function Notice({ children }: { children: ReactNode }) {
  return (
    <p role="note" className="flex items-center gap-2 text-[12px] text-[var(--text-secondary)]">
      <Info className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      {children}
    </p>
  );
}

/** A list section that loads on its own (detail panels): loading and error states in place. */
export function InlineLoading({ label }: { label: string }) {
  return <div role="status" aria-label={label}><Skeleton className="h-16 w-full" /></div>;
}

export function InlineError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div role="alert" className="flex items-center justify-between gap-3 rounded-[8px] border border-[var(--critical)]/30 p-3 text-[12px]">
      <span className="text-[var(--text-secondary)]">{message}</span>
      <Button size="sm" variant="outline" onClick={onRetry}>Retry</Button>
    </div>
  );
}

export function NoFilterResults({ onReset, what = 'findings' }: { onReset: () => void; what?: string }) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-[8px] border border-dashed border-[var(--border)] px-6 py-10 text-center">
      <p className="text-[13px] text-[var(--text-secondary)]">No {what} match the selected filters.</p>
      <Button size="sm" variant="outline" onClick={onReset}>Reset filters</Button>
    </div>
  );
}

export function AuditSkeleton() {
  return (
    <div className="space-y-4" role="status" aria-label="Loading audit results">
      <Skeleton className="h-10 w-full" />
      <div className="grid grid-cols-1 gap-3 min-[480px]:grid-cols-2 xl:grid-cols-4">
        {Array.from({ length: 4 }, (_, index) => <Skeleton key={index} className="h-[104px] w-full" />)}
      </div>
      <Skeleton className="h-48 w-full" />
    </div>
  );
}
