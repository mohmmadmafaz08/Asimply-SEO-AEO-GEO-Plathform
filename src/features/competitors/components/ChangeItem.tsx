import type { ReactNode } from 'react';
import type { CompetitorChange } from '@/src/lib/api/competitorSchemas';
import { formatDate } from '@/src/lib/utils';
import { PageUrl } from '@/src/features/audit/components/primitives';
import { changeLabel } from '../format';

/** One confirmed difference between two readings of a competitor page. It says what changed, never why or with what effect. */
export function ChangeItem({ change, actions }: { change: CompetitorChange; actions?: ReactNode }) {
  return (
    <li className="space-y-1.5 px-4 py-3 text-sm">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
        <div className="min-w-0">
          <p className="font-medium text-primary">{change.domain}: {changeLabel(change)}</p>
          <p className="text-secondary">{change.summary}</p>
        </div>
        {actions}
      </div>
      {(change.before !== null || change.after !== null) && (
        <dl className="grid gap-x-3 gap-y-1 text-sm sm:grid-cols-[auto_minmax(0,1fr)]">
          {change.before !== null && <><dt className="text-xs leading-5 text-muted">Before</dt><dd className="break-words text-secondary">{change.before}</dd></>}
          {change.after !== null && <><dt className="text-xs leading-5 text-muted">After</dt><dd className="break-words text-primary">{change.after}</dd></>}
        </dl>
      )}
      <p className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 text-xs text-muted">
        <span>Changed between {formatDate(change.observed_from)} and {formatDate(change.observed_to)}</span>
        {change.page_url && <PageUrl url={change.page_url} />}
      </p>
    </li>
  );
}
