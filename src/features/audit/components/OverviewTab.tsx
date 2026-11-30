import { Link } from 'react-router-dom';
import { CheckCircle2 } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/src/components/ui/card';
import { Button } from '@/src/components/ui/button';
import type { AnalysisRun } from '@/src/lib/api/analysisApi';
import type { AuditFinding, BoundedList } from '@/src/lib/api/auditApi';
import {
  CATEGORIES, CATEGORY_LABELS, categoryCounts, prioritizedFindings, SEVERITIES, SEVERITY_LABELS, severityCounts,
} from '../model';
import { MetricTile, SeverityPill, severitySwatchClass } from './primitives';
import { TruncationNotice, ZeroFindings } from './states';

type Props = {
  run: AnalysisRun;
  findings: BoundedList<AuditFinding>;
  issuesHref: string;
  findingHref: (findingId: string) => string;
};

function SeverityDistribution({ counts }: { counts: ReturnType<typeof severityCounts> }) {
  const present = SEVERITIES.filter((severity) => counts[severity] > 0);
  return (
    <div className="space-y-3">
      {/* Widths are each severity's share of the findings shown; the counts are the data. */}
      <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-[var(--surface-subtle)]" aria-hidden="true">
        {present.map((severity) => (
          <div key={severity} className={severitySwatchClass(severity)} style={{ width: `${(counts[severity] / counts.total) * 100}%` }} />
        ))}
      </div>
      <ul className="flex flex-wrap gap-x-5 gap-y-1.5 text-[13px]" aria-label="Findings by severity">
        {SEVERITIES.map((severity) => (
          <li key={severity} className="flex items-center gap-1.5">
            <span aria-hidden="true" className={`h-2 w-2 rounded-full ${severitySwatchClass(severity)}`} />
            <span className="text-[var(--text-secondary)]">{SEVERITY_LABELS[severity]}</span>
            <span className="tabular-nums font-medium text-[var(--text-primary)]">{counts[severity]}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function OverviewTab({ run, findings, issuesHref, findingHref }: Props) {
  const counts = severityCounts(findings.items);
  const byCategory = new Map(categoryCounts(findings.items).map((entry) => [entry.category, entry.count]));
  const preview = prioritizedFindings(findings.items, 5);

  return (
    <div className="space-y-6">
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6" aria-label="Audit metrics">
        <MetricTile label="Pages analysed" value={run.pagesDone} />
        <MetricTile label="Total findings" value={findings.total} />
        {/* Severity counts come from the loaded findings; say so when not all are loaded. */}
        {SEVERITIES.map((severity) => (
          <MetricTile key={severity} label={SEVERITY_LABELS[severity]} value={counts[severity]}
            hint={findings.truncated ? `In the first ${findings.items.length} loaded` : undefined} />
        ))}
      </dl>
      {findings.truncated && <TruncationNotice shown={findings.items.length} total={findings.total} />}

      {findings.total === 0 ? (
        <ZeroFindings />
      ) : (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
          <Card>
            <CardHeader className="flex-row items-center justify-between space-y-0">
              <CardTitle>Highest-priority findings</CardTitle>
              <Button asChild size="sm" variant="ghost"><Link to={issuesHref}>View all issues</Link></Button>
            </CardHeader>
            <CardContent>
              <ul className="divide-y divide-[var(--border)]">
                {preview.map((finding) => (
                  <li key={finding.id} className="flex flex-col gap-1.5 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <SeverityPill severity={finding.severity} />
                        <span className="text-[13px] font-medium text-[var(--text-primary)]">{finding.title}</span>
                      </div>
                      <p className="text-[12px] text-[var(--text-secondary)]">
                        {CATEGORY_LABELS[finding.category]} · <span className="break-all font-mono">{finding.pageUrl}</span>
                      </p>
                      <p className="line-clamp-2 text-[12px] text-[var(--text-muted)]">{finding.description}</p>
                    </div>
                    <Button asChild size="sm" variant="outline" className="shrink-0">
                      <Link to={findingHref(finding.id)}>Details</Link>
                    </Button>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>

          <div className="space-y-6">
            <Card>
              <CardHeader><CardTitle>Severity</CardTitle></CardHeader>
              <CardContent><SeverityDistribution counts={counts} /></CardContent>
            </Card>
            <Card>
              <CardHeader><CardTitle>Categories checked</CardTitle></CardHeader>
              <CardContent>
                <ul className="space-y-1.5 text-[13px]" aria-label="Findings by category">
                  {CATEGORIES.map((category) => (
                    <li key={category} className="flex items-center justify-between gap-3">
                      <span className="text-[var(--text-secondary)]">{CATEGORY_LABELS[category]}</span>
                      {byCategory.get(category)
                        ? <span className="tabular-nums font-medium text-[var(--text-primary)]">{byCategory.get(category)}</span>
                        : <span className="flex items-center gap-1 text-[12px] text-[var(--text-muted)]"><CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />No issues</span>}
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          </div>
        </div>
      )}
    </div>
  );
}
