import { Link } from 'react-router-dom';
import { Card, CardContent, CardHeader, CardTitle } from '@/src/components/ui/card';
import { Button } from '@/src/components/ui/button';
import type { AuditOverview } from '@/src/lib/api/auditSchemas';
import { CATEGORIES, CATEGORY_LABELS, type FindingFilters, HOMEPAGE_CATEGORIES, severityCountsFrom } from '../model';
import { confirmedBrokenLinks, skippedPages } from '../overviewModel';
import { CoveragePanel } from './CoveragePanel';
import { FixFirst } from './FixFirst';
import { KpiTile } from './KpiTile';
import { LimitationsPanel } from './LimitationsPanel';
import { RunStrip } from './RunStrip';
import { SeverityDistribution } from './SeverityDistribution';
import { Notice, ZeroFindings } from './states';

type Props = {
  projectId: string;
  overview: AuditOverview;
  issuesHref: (filters?: Partial<FindingFilters>) => string;
  pagesHref: string;
  findingHref: (findingId: string) => string;
};

const plural = (count: number, one: string, many: string) => `${count.toLocaleString('en')} ${count === 1 ? one : many}`;

/** Partial and failed coverage stated above the figures, so no number reads as covering the whole site. */
function CoverageNotices({ overview }: { overview: AuditOverview }) {
  const { run, counts, pages } = overview;
  return (
    <div className="space-y-1.5">
      {run.partial && (
        <Notice>Partial analysis: not every page of the website was crawled (page, time or budget limits). Results cover the crawled pages only.</Notice>
      )}
      {pages.failed > 0 && <Notice>{plural(pages.failed, 'page', 'pages')} could not be fetched; their content was not checked.</Notice>}
      {counts.limitations > 0 && (
        <Notice>
          {counts.limitations} analysis {counts.limitations === 1 ? 'limitation is' : 'limitations are'} listed separately in Issues: they
          describe what the analysis could not observe, not problems of the website.
        </Notice>
      )}
      {run.scope === 'site' && (
        <Notice>{counts.page_findings} page findings and {counts.site_findings} site-wide findings are stored for this analysis.</Notice>
      )}
    </div>
  );
}

function Tiles({ overview, issuesHref, pagesHref }: Pick<Props, 'overview' | 'issuesHref' | 'pagesHref'>) {
  const skipped = skippedPages(overview);
  const broken = confirmedBrokenLinks(overview);
  const sources = overview.summary?.broken_link_source_pages;
  return (
    <dl className="grid grid-cols-1 gap-3 min-[480px]:grid-cols-2 xl:grid-cols-4" aria-label="Audit metrics">
      <KpiTile label="Pages analysed" value={{ kind: 'measured', value: overview.pages.fetched }} href={pagesHref} linkLabel="View pages"
        detail={`${plural(overview.pages.failed, 'page', 'pages')} not fetched · ${skipped.kind === 'measured' ? `${skipped.value.toLocaleString('en')} skipped` : 'homepage only'}`} />
      <KpiTile label="Website issues" value={{ kind: 'measured', value: overview.counts.website_findings }}
        detail="Findings about the website itself" href={issuesHref({ source: 'website' })} linkLabel="View issues" />
      <KpiTile label="Analysis limitations" value={{ kind: 'measured', value: overview.counts.limitations }}
        detail="What could not be assessed; not website problems" href={issuesHref({ source: 'limitations' })} linkLabel="View limitations" />
      <KpiTile label="Confirmed broken links" value={broken} href={issuesHref({ categories: ['links'] })} linkLabel="View link issues"
        detail={typeof sources === 'number' ? `Linked from ${plural(sources, 'page', 'pages')}; two 404/410 answers each` : 'Two 404/410 answers each'} />
    </dl>
  );
}

function Categories({ overview }: { overview: AuditOverview }) {
  const byCategory = overview.counts.by_category;
  return (
    <ul className="space-y-1.5 text-[13px]" aria-label="Website findings by category">
      {(overview.run.scope === 'homepage' ? HOMEPAGE_CATEGORIES : CATEGORIES).map((category) => (
        <li key={category} className="flex items-center justify-between gap-3">
          <span className="text-[var(--text-secondary)]">{CATEGORY_LABELS[category]}</span>
          <span className="tabular-nums font-medium text-[var(--text-primary)]">{byCategory[category] ?? 0}</span>
        </li>
      ))}
    </ul>
  );
}

export function OverviewTab({ projectId, overview, issuesHref, pagesHref, findingHref }: Props) {
  const severities = severityCountsFrom(overview.counts.by_severity);
  const hasFindings = overview.counts.website_findings > 0;
  return (
    <div className="space-y-6">
      <RunStrip run={overview.run} />
      <CoverageNotices overview={overview} />
      <Tiles overview={overview} issuesHref={issuesHref} pagesHref={pagesHref} />

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <Card>
          <CardHeader className="flex-row items-center justify-between space-y-0">
            <CardTitle>Fix first</CardTitle>
            {hasFindings && <Button asChild size="sm" variant="ghost"><Link to={issuesHref({ source: 'website' })}>View all issues</Link></Button>}
          </CardHeader>
          <CardContent>
            {hasFindings ? <FixFirst projectId={projectId} runId={overview.run.id} findingHref={findingHref} /> : <ZeroFindings scope={overview.run.scope} />}
          </CardContent>
        </Card>
        <div className="space-y-6">
          <Card>
            <CardHeader><CardTitle>Website issues by severity</CardTitle></CardHeader>
            <CardContent>{hasFindings ? <SeverityDistribution counts={severities} /> : <p className="text-[13px] text-[var(--text-secondary)]">None detected.</p>}</CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle>Website issues by category</CardTitle></CardHeader>
            <CardContent><Categories overview={overview} /></CardContent>
          </Card>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>Crawl coverage</CardTitle></CardHeader>
          <CardContent><CoveragePanel overview={overview} /></CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>What this analysis could not assess</CardTitle></CardHeader>
          <CardContent><LimitationsPanel overview={overview} /></CardContent>
        </Card>
      </div>
    </div>
  );
}
