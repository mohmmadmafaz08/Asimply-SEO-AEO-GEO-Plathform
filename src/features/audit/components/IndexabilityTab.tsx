import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Info } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/src/components/ui/card';
import type { AuditOverview } from '@/src/lib/api/auditSchemas';
import {
  CANONICAL, INDEXABILITY_CATEGORIES, INDEXABILITY_DISCLAIMER, reasonRows, ROBOTS_LINKED_RULE, ROBOTS_STATUS, robotsSkippedPages,
} from '../indexabilityModel';
import type { LinkOutcomeGroup } from '../linkOutcomes';
import type { FindingFilters } from '../model';
import { distribution, INDEXABILITY } from '../overviewModel';
import { INDEXABILITY_STATES, type IndexabilityState, type PageListFilters } from '../pageModel';
import { DistributionBar } from './DistributionBar';
import { NonIndexableList } from './NonIndexableList';

type Props = {
  projectId: string;
  overview: AuditOverview;
  issuesHref: (filters?: Partial<FindingFilters>) => string;
  pagesHref: (filters?: Partial<PageListFilters>) => string;
  linksHref: (groups?: LinkOutcomeGroup[]) => string;
  pageHref: (pageId: string) => string;
};

const LINK = 'font-medium text-[var(--accent)] hover:underline';
const isState = (key: string): key is IndexabilityState => (INDEXABILITY_STATES as readonly string[]).includes(key);

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-1.5">
      <dt className="text-[var(--text-secondary)]">{label}</dt>
      <dd className="text-right tabular-nums font-medium text-[var(--text-primary)]">{children}</dd>
    </div>
  );
}

function Reasons({ overview }: { overview: AuditOverview }) {
  const rows = reasonRows(overview.pages.by_indexability_reason);
  if (rows.length === 0) return <p className="text-[12px] text-[var(--text-secondary)]">No reason for exclusion was recorded on any page.</p>;
  return (
    <table className="w-full text-left text-[12px]">
      <caption className="pb-1 text-left text-[13px] font-medium text-[var(--text-primary)]">Why pages are not indexable</caption>
      <thead className="sr-only"><tr><th scope="col">Reason</th><th scope="col">Pages</th></tr></thead>
      <tbody className="divide-y divide-[var(--border)]">
        {rows.map((row) => (
          <tr key={row.key}><td className="py-1.5 pr-3 text-[var(--text-secondary)]">{row.label}</td><td className="py-1.5 text-right tabular-nums font-medium">{row.pages}</td></tr>
        ))}
      </tbody>
      <tfoot><tr><td colSpan={2} className="pt-1.5 text-[11px] text-[var(--text-secondary)]">A page with several reasons is counted under each.</td></tr></tfoot>
    </table>
  );
}

function Robots({ overview, issuesHref, linksHref }: Pick<Props, 'overview' | 'issuesHref' | 'linksHref'>) {
  const skipped = robotsSkippedPages(overview);
  const blocked = overview.link_targets.by_outcome.robots_blocked ?? 0;
  return (
    <>
      <dl className="divide-y divide-[var(--border)] text-[12px]">
        <Row label="File status">{overview.run.robots_status ? ROBOTS_STATUS[overview.run.robots_status] ?? overview.run.robots_status : 'Not checked'}</Row>
        <Row label="Pages not crawled because robots.txt disallows them">{skipped.kind === 'measured' ? skipped.value : 'Not available'}</Row>
        <Row label="Link targets blocked by robots.txt (the target or a redirect from it)">
          {blocked > 0 ? <Link to={linksHref(['robots_blocked'])} className={LINK}>{blocked}<span className="sr-only"> (view in Links)</span></Link> : 0}
        </Row>
      </dl>
      <p className="pt-2 text-[12px]">
        <Link to={issuesHref({ source: 'website', rules: [ROBOTS_LINKED_RULE] })} className={LINK}>Findings: blocked by robots.txt but linked</Link>
      </p>
    </>
  );
}

function RelatedIssues({ overview, issuesHref }: Pick<Props, 'overview' | 'issuesHref'>) {
  return (
    <ul className="-mx-2 text-[13px]" aria-label="Related website issues">
      {INDEXABILITY_CATEGORIES.map(({ category, label }) => {
        const count = overview.counts.by_category[category] ?? 0;
        return (
          <li key={category}>
            <Link to={issuesHref({ source: 'website', categories: [category] })}
              className="flex items-center justify-between gap-3 rounded-[6px] px-2 py-1 hover:bg-[var(--surface-subtle)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--accent)]">
              <span className="text-[var(--text-secondary)]">{label}</span><span className="tabular-nums font-medium text-[var(--text-primary)]">{count}</span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

/** Technical indexability of a site run: states, reasons, canonical links, robots.txt and the related findings. */
export function IndexabilityTab({ projectId, overview, issuesHref, pagesHref, linksHref, pageHref }: Props) {
  if (overview.run.scope !== 'site') {
    return <p className="text-[13px] text-[var(--text-secondary)]">Indexability, canonical and robots signals are collected only in a full-site analysis. This homepage analysis did not collect them.</p>;
  }
  const nonIndexable = overview.pages.by_indexability.non_indexable ?? 0;
  return (
    <div className="space-y-5">
      <p role="note" className="flex gap-2 rounded-[8px] border border-[var(--border)] bg-[var(--surface-subtle)] px-3.5 py-2.5 text-[12px] text-[var(--text-primary)]">
        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />{INDEXABILITY_DISCLAIMER}
      </p>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader className="pb-1"><CardTitle>Technical indexability</CardTitle></CardHeader>
          <CardContent className="space-y-5 pt-2">
            <DistributionBar label="Pages by state" unit={['page', 'pages']} emptyText="No pages were stored for this analysis."
              distribution={distribution(overview.pages.by_indexability, INDEXABILITY)} hrefFor={(key) => (isState(key) ? pagesHref({ indexability: [key] }) : null)} />
            <Reasons overview={overview} />
          </CardContent>
        </Card>
        <div className="space-y-5">
          <Card>
            <CardHeader className="pb-1"><CardTitle>Canonical links</CardTitle></CardHeader>
            <CardContent className="pt-2">
              <DistributionBar label="Pages by canonical link" unit={['page', 'pages']} emptyText="No pages were stored for this analysis."
                distribution={distribution(overview.pages.by_canonical_kind, CANONICAL)} />
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-1"><CardTitle>robots.txt</CardTitle></CardHeader>
            <CardContent className="pt-2"><Robots overview={overview} issuesHref={issuesHref} linksHref={linksHref} /></CardContent>
          </Card>
        </div>
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
        <Card>
          <CardHeader className="flex-row items-baseline justify-between gap-3 pb-1">
            <CardTitle>Non-indexable pages ({nonIndexable})</CardTitle>
            {nonIndexable > 0 && <Link to={pagesHref({ indexability: ['non_indexable'] })} className={`text-[12px] ${LINK}`}>Open in Pages</Link>}
          </CardHeader>
          <CardContent className="pt-2"><NonIndexableList projectId={projectId} runId={overview.run.id} pageHref={pageHref} /></CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-1">
            <CardTitle>Related website issues</CardTitle>
            <p className="text-[12px] text-[var(--text-secondary)]">Noindex, canonical, hreflang and structured-data findings of this analysis.</p>
          </CardHeader>
          <CardContent className="pt-1"><RelatedIssues overview={overview} issuesHref={issuesHref} /></CardContent>
        </Card>
      </div>
    </div>
  );
}
