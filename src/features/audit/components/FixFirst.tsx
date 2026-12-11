import { Link } from 'react-router-dom';
import { ChevronRight } from 'lucide-react';
import { Button } from '@/src/components/ui/button';
import { cn } from '@/src/lib/utils';
import { CATEGORY_LABELS } from '../model';
import { ruleName } from '../ruleCatalog';
import { errorMessage, useFindings } from '../useAudit';
import { EvidenceLevelBadge } from './EvidenceLevelBadge';
import { SeverityPill } from './primitives';
import { InlineError, InlineLoading } from './states';

export const FIX_FIRST_SIZE = 8;
/** Rows shown below the sm breakpoint; the rest stay one tap away through "View all". */
export const FIX_FIRST_MOBILE = 3;
const QUERY = { filters: { attribution: ['website' as const] }, sort: 'severity' as const, cursor: null, limit: FIX_FIRST_SIZE };

type Props = {
  projectId: string; runId: string; total: number; findingHref: (id: string) => string; viewAllHref: string;
  /** Rows shown; the query is the same, so the Project Overview and the audit share one cached result. */
  rows?: number;
};

const plural = (count: number) => `${count.toLocaleString('en')} website ${count === 1 ? 'issue' : 'issues'}`;

/**
 * The most severe website findings in the server's order (severity, then title). Never a score. Each row is one link
 * to the finding's details (one tab stop, Enter opens it); the location is text, so links are never nested.
 */
export function FixFirst({ projectId, runId, total, findingHref, viewAllHref, rows = FIX_FIRST_SIZE }: Props) {
  const findings = useFindings(projectId, runId, QUERY);
  if (findings.isPending) return <InlineLoading label="Loading the most severe findings" />;
  if (findings.isError || !findings.data) {
    return <InlineError message={errorMessage(findings.error, 'Could not load findings.')} onRetry={() => void findings.refetch()} />;
  }
  const items = findings.data.items.slice(0, rows);
  return (
    <div>
      <ol className="divide-y divide-line border-y border-line" aria-label="Most severe website findings">
        {items.map((finding, index) => {
          const rule = ruleName(finding.rule_id);
          const location = finding.page ? finding.page.url
            : `Site-wide · ${finding.affected_pages} ${finding.affected_pages === 1 ? 'page' : 'pages'}`;
          return (
            <li key={finding.id} className={cn(index >= FIX_FIRST_MOBILE && 'max-sm:hidden')}>
              <Link to={findingHref(finding.id)}
                className="group flex items-start gap-3 py-2.5 transition-colors hover:bg-subtle -outline-offset-2">
                <span className="flex w-[72px] shrink-0 pt-px"><SeverityPill severity={finding.severity} /></span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium text-primary">{finding.title}</span>
                  <span className="block truncate text-xs text-muted">
                    {CATEGORY_LABELS[finding.category]}{rule && ` · ${rule}`} · <span className={finding.page ? 'font-mono' : undefined}>{location}</span>
                  </span>
                </span>
                <span className="flex shrink-0 items-center gap-1">
                  <EvidenceLevelBadge level={finding.evidence_level} describe={false} />
                  <ChevronRight className="h-4 w-4 text-muted" aria-hidden="true" />
                </span>
              </Link>
            </li>
          );
        })}
      </ol>
      {total > Math.min(items.length, FIX_FIRST_MOBILE) && (
        <div className={cn('mt-2 flex justify-end', total <= items.length && 'sm:hidden')}>
          <Button asChild variant="outline" className="max-sm:w-full">
            <Link to={viewAllHref}>View all {plural(total)}</Link>
          </Button>
        </div>
      )}
    </div>
  );
}
