import { Info } from 'lucide-react';
import { Skeleton } from '@/src/components/ui/skeleton';
import { Button } from '@/src/components/ui/button';

export const ZERO_FINDINGS_MESSAGE = 'No issues were detected by the implemented homepage checks.';

/** Zero findings is a valid result for the checks that exist, not a statement of overall quality. */
export function ZeroFindings() {
  return (
    <div role="status" className="rounded-[8px] border border-[var(--border)] bg-[var(--surface-subtle)] p-4 text-[13px]">
      <p className="font-medium text-[var(--text-primary)]">{ZERO_FINDINGS_MESSAGE}</p>
      <p className="mt-1 text-[var(--text-secondary)]">
        This covers the checks that are currently implemented (HTTP status, title, meta description, headings,
        internal links and text content) on the analysed pages only. Other pages and other kinds of checks are not
        included.
      </p>
    </div>
  );
}

export function TruncationNotice({ shown, total }: { shown: number; total: number }) {
  return (
    <p role="note" className="flex items-center gap-2 text-[12px] text-[var(--text-secondary)]">
      <Info className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      Showing the first {shown} of {total}. Counts below are for the items shown.
    </p>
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
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {Array.from({ length: 6 }, (_, index) => <Skeleton key={index} className="h-[72px] w-full" />)}
      </div>
      <Skeleton className="h-48 w-full" />
    </div>
  );
}
