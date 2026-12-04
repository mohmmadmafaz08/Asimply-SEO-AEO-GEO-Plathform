import { Link } from 'react-router-dom';
import { Card, CardContent, CardHeader, CardTitle } from '@/src/components/ui/card';
import type { AuditOverview } from '@/src/lib/api/auditSchemas';
import { CATEGORIES, CATEGORY_LABELS, type FindingFilters, HOMEPAGE_CATEGORIES, severityCountsFrom } from '../model';
import type { LinkOutcomeGroup } from '../linkOutcomes';
import { confirmedBrokenLinks, limitationLines, rulesNotEvaluated, skippedPages } from '../overviewModel';
import type { PageListFilters } from '../pageModel';
import { CoveragePanel } from './CoveragePanel';
import { CoverageSummary } from './CoverageSummary';
import { FixFirst } from './FixFirst';
import { KpiTile } from './KpiTile';
import { LimitationsPanel } from './LimitationsPanel';
import { ResponsiveSection } from './ResponsiveSection';
import { SeverityDistribution } from './SeverityDistribution';
import { ZeroFindings } from './states';

type Props = {
  projectId: string;
  overview: AuditOverview;
  issuesHref: (filters?: Partial<FindingFilters>) => string;
  /** The Pages tab with these filters (none: every page). */
  pagesHref: (filters?: Partial<PageListFilters>) => string;
  /** The Links tab showing these outcome groups. */
  linksHref: (groups?: LinkOutcomeGroup[]) => string;
  findingHref: (findingId: string) => string;
};

const plural = (count: number, one: string, many: string) => `${count.toLocaleString('en')} ${count === 1 ? one : many}`;

function Tiles({ overview, issuesHref, pagesHref, linksHref }: Pick<Props, 'overview' | 'issuesHref' | 'pagesHref' | 'linksHref'>) {
  const skipped = skippedPages(overview);
  const broken = confirmedBrokenLinks(overview);
  const sources = overview.summary?.broken_link_source_pages;
  return (
    <dl className="grid grid-cols-2 gap-3 xl:grid-cols-4" aria-label="Audit metrics">
      <KpiTile label="Pages analysed" value={{ kind: 'measured', value: overview.pages.fetched }} href={pagesHref()} linkLabel="View pages"
        detail={`${plural(overview.pages.failed, 'page', 'pages')} not fetched · ${skipped.kind === 'measured' ? `${skipped.value.toLocaleString('en')} skipped` : 'homepage only'}`} />
      <KpiTile label="Website issues" value={{ kind: 'measured', value: overview.counts.website_findings }}
        detail="Findings about the website itself" href={issuesHref({ source: 'website' })} linkLabel="View issues" />
      <KpiTile label="Analysis limitations" value={{ kind: 'measured', value: overview.counts.limitations }}
        detail="What could not be assessed; not website problems" href={issuesHref({ source: 'limitations' })} linkLabel="View limitations" />
      <KpiTile label="Confirmed broken links" value={broken} href={linksHref(['confirmed_broken'])} linkLabel="View broken links"
        detail={typeof sources === 'number' ? `Linked from ${plural(sources, 'page', 'pages')}; two 404/410 answers each` : 'Two 404/410 answers each'} />
    </dl>
  );
}

function Categories({ overview, issuesHref }: Pick<Props, 'overview' | 'issuesHref'>) {
  const byCategory = overview.counts.by_category;
  return (
    <ul className="-mx-2 text-[13px]" aria-label="Website issues by category">
      {(overview.run.scope === 'homepage' ? HOMEPAGE_CATEGORIES : CATEGORIES).map((category) => {
        const count = byCategory[category] ?? 0;
        const row = (
          <>
            <span className="text-[var(--text-secondary)]">{CATEGORY_LABELS[category]}</span>
            <span className="tabular-nums font-medium text-[var(--text-primary)]">{count}</span>
          </>
        );
        return (
          <li key={category}>
            {count > 0 ? (
              <Link to={issuesHref({ source: 'website', categories: [category] })}
                className="flex items-center justify-between gap-3 rounded-[6px] px-2 py-1 hover:bg-[var(--surface-subtle)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--accent)]">
                {row}
              </Link>
            ) : <span className="flex items-center justify-between gap-3 px-2 py-1">{row}</span>}
          </li>
        );
      })}
    </ul>
  );
}

export function OverviewTab({ projectId, overview, issuesHref, pagesHref, linksHref, findingHref }: Props) {
  const severities = severityCountsFrom(overview.counts.by_severity);
  const websiteIssues = overview.counts.website_findings;
  const limitationCount = overview.run.scope === 'site' && overview.summary
    ? limitationLines(overview).length + rulesNotEvaluated(overview).length : null;
  return (
    <div className="space-y-5">
      <CoverageSummary overview={overview} />
      <Tiles overview={overview} issuesHref={issuesHref} pagesHref={pagesHref} linksHref={linksHref} />

      <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
        <Card>
          <CardHeader className="pb-1">
            <CardTitle>Fix first</CardTitle>
            <p className="text-[12px] text-[var(--text-secondary)]">The most severe website issues, most severe first.</p>
          </CardHeader>
          <CardContent className="pt-1">
            {websiteIssues > 0
              ? <FixFirst projectId={projectId} runId={overview.run.id} total={websiteIssues} findingHref={findingHref} viewAllHref={issuesHref({ source: 'website' })} />
              : <ZeroFindings scope={overview.run.scope} />}
          </CardContent>
        </Card>
        <div className="space-y-5">
          <Card>
            <CardHeader className="pb-1"><CardTitle>Website issues by severity</CardTitle></CardHeader>
            <CardContent className="pt-2">
              {websiteIssues > 0
                ? <SeverityDistribution counts={severities} hrefFor={(severity) => issuesHref({ source: 'website', severities: [severity] })} />
                : <p className="text-[13px] text-[var(--text-secondary)]">None detected.</p>}
            </CardContent>
          </Card>
          <ResponsiveSection title="Website issues by category" meta={websiteIssues > 0 ? plural(websiteIssues, 'issue', 'issues') : undefined}>
            <Categories overview={overview} issuesHref={issuesHref} />
          </ResponsiveSection>
        </div>
      </div>

      <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader className="pb-1"><CardTitle>Crawl coverage</CardTitle></CardHeader>
          <CardContent className="pt-2"><CoveragePanel overview={overview} pagesHref={pagesHref} linksHref={linksHref} /></CardContent>
        </Card>
        <ResponsiveSection title="What this analysis could not assess" meta={limitationCount ? `${limitationCount} recorded` : undefined}>
          <LimitationsPanel overview={overview} />
        </ResponsiveSection>
      </div>
    </div>
  );
}
