import { Link } from 'react-router-dom';
import { MetricStrip } from '@/src/components/shared/Metrics';
import { Section } from '@/src/components/shared/Section';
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
    <MetricStrip label="Audit metrics">
      <KpiTile label="Pages analysed" value={{ kind: 'measured', value: overview.pages.fetched }} href={pagesHref()} linkLabel="View pages"
        detail={`${plural(overview.pages.failed, 'page', 'pages')} not fetched · ${skipped.kind === 'measured' ? `${skipped.value.toLocaleString('en')} skipped` : 'homepage only'}`} />
      <KpiTile label="Website issues" value={{ kind: 'measured', value: overview.counts.website_findings }}
        detail="Findings about the website itself" href={issuesHref({ source: 'website' })} linkLabel="View issues" />
      <KpiTile label="Analysis limitations" value={{ kind: 'measured', value: overview.counts.limitations }}
        detail="What could not be assessed; not website problems" href={issuesHref({ source: 'limitations' })} linkLabel="View limitations" />
      <KpiTile label="Confirmed broken links" value={broken} href={linksHref(['confirmed_broken'])} linkLabel="View broken links"
        detail={typeof sources === 'number' ? `Linked from ${plural(sources, 'page', 'pages')}; two 404/410 answers each` : 'Two 404/410 answers each'} />
    </MetricStrip>
  );
}

function Categories({ overview, issuesHref }: Pick<Props, 'overview' | 'issuesHref'>) {
  const byCategory = overview.counts.by_category;
  return (
    <ul className="-mx-2 text-sm" aria-label="Website issues by category">
      {(overview.run.scope === 'homepage' ? HOMEPAGE_CATEGORIES : CATEGORIES).map((category) => {
        const count = byCategory[category] ?? 0;
        const row = (
          <>
            <span className="text-secondary">{CATEGORY_LABELS[category]}</span>
            <span className={count > 0 ? 'font-medium tabular-nums text-primary' : 'tabular-nums text-muted'}>{count}</span>
          </>
        );
        return (
          <li key={category}>
            {count > 0 ? (
              <Link to={issuesHref({ source: 'website', categories: [category] })}
                className="flex items-center justify-between gap-3 rounded-md px-2 py-1 hover:bg-subtle">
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
    <div className="space-y-9">
      <div className="space-y-3">
        <Tiles overview={overview} issuesHref={issuesHref} pagesHref={pagesHref} linksHref={linksHref} />
        <CoverageSummary overview={overview} />
      </div>

      <div className="grid grid-cols-[minmax(0,1fr)] gap-x-12 gap-y-9 lg:grid-cols-[minmax(0,1fr)_300px]">
        <Section title="Fix first" description="The most severe website issues, most severe first.">
          {websiteIssues > 0
            ? <FixFirst projectId={projectId} runId={overview.run.id} total={websiteIssues} findingHref={findingHref} viewAllHref={issuesHref({ source: 'website' })} />
            : <ZeroFindings scope={overview.run.scope} />}
        </Section>
        <div className="space-y-7">
          <Section title="Website issues by severity">
            {websiteIssues > 0
              ? <SeverityDistribution counts={severities} hrefFor={(severity) => issuesHref({ source: 'website', severities: [severity] })} />
              : <p className="text-sm text-secondary">None detected.</p>}
          </Section>
          <ResponsiveSection title="Website issues by category" meta={websiteIssues > 0 ? plural(websiteIssues, 'issue', 'issues') : undefined}>
            <Categories overview={overview} issuesHref={issuesHref} />
          </ResponsiveSection>
        </div>
      </div>

      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-x-12 gap-y-9 lg:grid-cols-2">
        <Section title="Crawl coverage">
          <CoveragePanel overview={overview} pagesHref={pagesHref} linksHref={linksHref} />
        </Section>
        <ResponsiveSection title="What this analysis could not assess" meta={limitationCount ? `${limitationCount} recorded` : undefined}>
          <LimitationsPanel overview={overview} />
        </ResponsiveSection>
      </div>
    </div>
  );
}