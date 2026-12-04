import { Link } from 'react-router-dom';
import { Button } from '@/src/components/ui/button';
import { findingEvidenceLevel } from '../evidenceLevels';
import { CATEGORY_LABELS } from '../model';
import { ruleName } from '../ruleCatalog';
import { errorMessage, useFindings } from '../useAudit';
import { EvidenceLevelBadge } from './EvidenceLevelBadge';
import { PageUrl, SeverityPill } from './primitives';
import { InlineError, InlineLoading } from './states';

export const FIX_FIRST_SIZE = 8;
const QUERY = { filters: { attribution: ['website' as const] }, sort: 'severity' as const, cursor: null, limit: FIX_FIRST_SIZE };

type Props = { projectId: string; runId: string; findingHref: (id: string) => string };

/** The most severe website findings in the server's order (severity, then title). Never a score. */
export function FixFirst({ projectId, runId, findingHref }: Props) {
  const findings = useFindings(projectId, runId, QUERY);
  if (findings.isPending) return <InlineLoading label="Loading the most severe findings" />;
  if (findings.isError || !findings.data) {
    return <InlineError message={errorMessage(findings.error, 'Could not load findings.')} onRetry={() => void findings.refetch()} />;
  }
  return (
    <ol className="divide-y divide-[var(--border)]" aria-label="Most severe website findings">
      {findings.data.items.map((finding) => (
        <li key={finding.id} className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <SeverityPill severity={finding.severity} />
              <span className="text-[13px] font-medium text-[var(--text-primary)]">{finding.title}</span>
              <EvidenceLevelBadge level={findingEvidenceLevel(finding)} />
            </div>
            <p className="text-[12px] text-[var(--text-secondary)]">
              {CATEGORY_LABELS[finding.category]}{ruleName(finding.rule_id) && ` · ${ruleName(finding.rule_id)}`}
            </p>
            <p className="text-[12px] text-[var(--text-secondary)]">
              {finding.page ? <PageUrl url={finding.page.url} />
                : `Site-wide: ${finding.affected_pages} ${finding.affected_pages === 1 ? 'page' : 'pages'}`}
            </p>
          </div>
          <Button asChild size="sm" variant="outline" className="shrink-0">
            <Link to={findingHref(finding.id)}>Details<span className="sr-only">: {finding.title}</span></Link>
          </Button>
        </li>
      ))}
    </ol>
  );
}
