import { Link } from 'react-router-dom';
import { CheckCircle2 } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/src/components/ui/card';
import { Button } from '@/src/components/ui/button';
import type { AuditOverview } from '@/src/lib/api/auditSchemas';
import { CATEGORIES, CATEGORY_LABELS, HOMEPAGE_CATEGORIES, SEVERITIES, SEVERITY_LABELS, type SeverityCounts, severityCountsFrom } from '../model';
import { errorMessage, useFindings } from '../useAudit';
import { MetricTile, SeverityPill, severitySwatchClass } from './primitives';
import { InlineError, InlineLoading, Notice, ZeroFindings } from './states';

type Props = {
  projectId: string;
  overview: AuditOverview;
  issuesHref: string;
  findingHref: (findingId: string) => string;
};

const PREVIEW = { filters: { attribution: ['website' as const] }, sort: 'severity' as const, cursor: null, limit: 5 };

function SeverityDistribution({ counts }: { counts: SeverityCounts }) {
  const present = SEVERITIES.filter((severity) => counts[severity] > 0);
  return (
    <div className="space-y-3">
      {/* Widths are each severity's share of the website findings; the counts are the data. */}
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

/** What the counts cover: partial crawls, failed pages, limitations, page vs site findings, omitted findings. */
function Coverage({ overview }: { overview: AuditOverview }) {
  const { run, counts, pages, summary } = overview;
  return (
    <div className="space-y-1.5">
      {run.partial && (
        <Notice>Partial analysis: not every page of the website was crawled (page, time or budget limits). Results cover the crawled pages only.</Notice>
      )}
      {pages.failed > 0 && <Notice>{pages.failed} {pages.failed === 1 ? 'page' : 'pages'} could not be fetched; their content was not checked.</Notice>}
      {counts.limitations > 0 && (
        <Notice>
          {counts.limitations} analysis {counts.limitations === 1 ? 'limitation is' : 'limitations are'} listed separately in Issues: they
          describe what the analysis could not observe, not problems of the website.
        </Notice>
      )}
      {run.scope === 'site' && (
        <Notice>{counts.page_findings} page findings and {counts.site_findings} site-wide findings are stored for this analysis.</Notice>
      )}
      {summary && summary.site_findings_omitted > 0 && (
        <Notice>
          {summary.site_findings_omitted} further site-wide findings were detected but not stored ({summary.site_findings_detected} detected,
          at most 1,000 are kept per analysis; the lowest-ranked were left out).
        </Notice>
      )}
    </div>
  );
}

function Preview({ projectId, runId, findingHref }: { projectId: string; runId: string; findingHref: (id: string) => string }) {
  const preview = useFindings(projectId, runId, PREVIEW);
  if (preview.isPending) return <InlineLoading label="Loading highest-priority findings" />;
  if (preview.isError || !preview.data) {
    return <InlineError message={errorMessage(preview.error, 'Could not load findings.')} onRetry={() => void preview.refetch()} />;
  }
  return (
    <ul className="divide-y divide-[var(--border)]">
      {preview.data.items.map((finding) => (
        <li key={finding.id} className="flex flex-col gap-1.5 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <SeverityPill severity={finding.severity} />
              <span className="text-[13px] font-medium text-[var(--text-primary)]">{finding.title}</span>
            </div>
            <p className="text-[12px] text-[var(--text-secondary)]">
              {CATEGORY_LABELS[finding.category]} · <span className="break-all font-mono">{finding.page?.url ?? `${finding.affected_pages} pages`}</span>
            </p>
            <p className="line-clamp-2 text-[12px] text-[var(--text-muted)]">{finding.description}</p>
          </div>
          <Button asChild size="sm" variant="outline" className="shrink-0">
            <Link to={findingHref(finding.id)}>Details</Link>
          </Button>
        </li>
      ))}
    </ul>
  );
}

export function OverviewTab({ projectId, overview, issuesHref, findingHref }: Props) {
  const counts = severityCountsFrom(overview.counts.by_severity);
  const byCategory = overview.counts.by_category;

  return (
    <div className="space-y-6">
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6" aria-label="Audit metrics">
        <MetricTile label="Pages analysed" value={overview.pages.fetched} />
        <MetricTile label="Website findings" value={overview.counts.website_findings} />
        {SEVERITIES.map((severity) => <MetricTile key={severity} label={SEVERITY_LABELS[severity]} value={counts[severity]} />)}
      </dl>
      <Coverage overview={overview} />

      {overview.counts.website_findings === 0 ? (
        <ZeroFindings scope={overview.run.scope} />
      ) : (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
          <Card>
            <CardHeader className="flex-row items-center justify-between space-y-0">
              <CardTitle>Highest-priority findings</CardTitle>
              <Button asChild size="sm" variant="ghost"><Link to={issuesHref}>View all issues</Link></Button>
            </CardHeader>
            <CardContent><Preview projectId={projectId} runId={overview.run.id} findingHref={findingHref} /></CardContent>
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
                  {(overview.run.scope === 'homepage' ? HOMEPAGE_CATEGORIES : CATEGORIES).map((category) => (
                    <li key={category} className="flex items-center justify-between gap-3">
                      <span className="text-[var(--text-secondary)]">{CATEGORY_LABELS[category]}</span>
                      {byCategory[category]
                        ? <span className="tabular-nums font-medium text-[var(--text-primary)]">{byCategory[category]}</span>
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
