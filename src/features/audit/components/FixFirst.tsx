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

type Props = { projectId: string; runId: string; total: number; findingHref: (id: string) => string; viewAllHref: string };

const plural = (count: number) => `${count.toLocaleString('en')} website ${count === 1 ? 'issue' : 'issues'}`;

/**
 * The most severe website findings in the server's order (severity, then title). Never a score. Each row is one link
 * to the finding's details (one tab stop, Enter opens it); the location is text, so links are never nested.
 */
export function FixFirst({ projectId, runId, total, findingHref, viewAllHref }: Props) {
  const findings = useFindings(projectId, runId, QUERY);
  if (findings.isPending) return <InlineLoading label="Loading the most severe findings" />;
  if (findings.isError || !findings.data) {
    return <InlineError message={errorMessage(findings.error, 'Could not load findings.')} onRetry={() => void findings.refetch()} />;
  }
  const items = findings.data.items;
  return (
    <div>
      <ol className="-mx-2 divide-y divide-[var(--border)]" aria-label="Most severe website findings">
        {items.map((finding, index) => {
          const rule = ruleName(finding.rule_id);
          const location = finding.page ? finding.page.url
            : `Site-wide · ${finding.affected_pages} ${finding.affected_pages === 1 ? 'page' : 'pages'}`;
          return (
            <li key={finding.id} className={cn(index >= FIX_FIRST_MOBILE && 'max-sm:hidden')}>
              <Link to={findingHref(finding.id)}
                className="group flex items-start gap-2.5 rounded-[6px] px-2 py-2 hover:bg-[var(--surface-subtle)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--accent)]">
                <span className="w-[74px] shrink-0"><SeverityPill severity={finding.severity} /></span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[13px] font-medium leading-5 text-[var(--text-primary)] group-hover:underline">{finding.title}</span>
                  <span className="block truncate text-[12px] leading-4 text-[var(--text-secondary)]">
                    {CATEGORY_LABELS[finding.category]}{rule && ` · ${rule}`} · <span className="font-mono">{location}</span>
                  </span>
                </span>
                <span className="flex shrink-0 items-center gap-1">
                  <EvidenceLevelBadge level={finding.evidence_level} describe={false} />
                  <ChevronRight className="h-4 w-4 text-[var(--text-secondary)]" aria-hidden="true" />
                </span>
              </Link>
            </li>
          );
        })}
      </ol>
      {total > Math.min(items.length, FIX_FIRST_MOBILE) && (
        <div className={cn('mt-2 flex justify-end', total <= items.length && 'sm:hidden')}>
          <Button asChild size="sm" variant="outline" className="max-sm:w-full">
            <Link to={viewAllHref}>View all {plural(total)}</Link>
          </Button>
        </div>
      )}
    </div>
  );
}
