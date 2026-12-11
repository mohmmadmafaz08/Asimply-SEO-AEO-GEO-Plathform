import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Section } from '@/src/components/shared/Section';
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

const LINK = 'font-medium text-accent hover:underline';
const isState = (key: string): key is IndexabilityState => (INDEXABILITY_STATES as readonly string[]).includes(key);

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-1.5">
      <dt className="text-secondary">{label}</dt>
      <dd className="text-right tabular-nums font-medium text-primary">{children}</dd>
    </div>
  );
}

function Reasons({ overview }: { overview: AuditOverview }) {
  const rows = reasonRows(overview.pages.by_indexability_reason);
  if (rows.length === 0) return <p className="text-xs text-secondary">No reason for exclusion was recorded on any page.</p>;
  return (
    <table className="w-full text-left text-sm">
      <caption className="pb-1 text-left text-sm font-medium text-primary">Why pages are not indexable</caption>
      <thead className="sr-only"><tr><th scope="col">Reason</th><th scope="col">Pages</th></tr></thead>
      <tbody className="divide-y divide-line">
        {rows.map((row) => (
          <tr key={row.key}><td className="py-1.5 pr-3 text-secondary">{row.label}</td><td className="py-1.5 text-right tabular-nums font-medium">{row.pages}</td></tr>
        ))}
      </tbody>
      <tfoot><tr><td colSpan={2} className="pt-1.5 text-xs text-muted">A page with several reasons is counted under each.</td></tr></tfoot>
    </table>
  );
}

function Robots({ overview, issuesHref, linksHref }: Pick<Props, 'overview' | 'issuesHref' | 'linksHref'>) {
  const skipped = robotsSkippedPages(overview);
  const blocked = overview.link_targets.by_outcome.robots_blocked ?? 0;
  return (
    <>
      <dl className="divide-y divide-line text-sm">
        <Row label="File status">{overview.run.robots_status ? ROBOTS_STATUS[overview.run.robots_status] ?? overview.run.robots_status : 'Not checked'}</Row>
        <Row label="Pages not crawled because robots.txt disallows them">{skipped.kind === 'measured' ? skipped.value : 'Not available'}</Row>
        <Row label="Link targets blocked by robots.txt (the target or a redirect from it)">
          {blocked > 0 ? <Link to={linksHref(['robots_blocked'])} className={LINK}>{blocked}<span className="sr-only"> (view in Links)</span></Link> : 0}
        </Row>
      </dl>
      <p className="pt-2 text-sm">
        <Link to={issuesHref({ source: 'website', rules: [ROBOTS_LINKED_RULE] })} className={LINK}>Findings: blocked by robots.txt but linked</Link>
      </p>
    </>
  );
}

function RelatedIssues({ overview, issuesHref }: Pick<Props, 'overview' | 'issuesHref'>) {
  return (
    <ul className="-mx-2 text-sm" aria-label="Related website issues">
      {INDEXABILITY_CATEGORIES.map(({ category, label }) => {
        const count = overview.counts.by_category[category] ?? 0;
        return (
          <li key={category}>
            <Link to={issuesHref({ source: 'website', categories: [category] })}
              className="flex items-center justify-between gap-3 rounded-md px-2 py-1.5 transition-colors hover:bg-hover -outline-offset-2">
              <span className="text-secondary">{label}</span><span className="tabular-nums font-medium text-primary">{count}</span>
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
    return <p className="text-sm text-secondary">Indexability, canonical and robots signals are collected only in a full-site analysis. This homepage analysis did not collect them.</p>;
  }
  const nonIndexable = overview.pages.by_indexability.non_indexable ?? 0;
  return (
    <div className="space-y-9">
      <p role="note" className="max-w-3xl text-sm text-secondary">{INDEXABILITY_DISCLAIMER}</p>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-x-12 gap-y-9 lg:grid-cols-2">
        <Section title="Technical indexability">
          <div className="space-y-6">
            <DistributionBar label="Pages by state" unit={['page', 'pages']} emptyText="No pages were stored for this analysis."
              distribution={distribution(overview.pages.by_indexability, INDEXABILITY)} hrefFor={(key) => (isState(key) ? pagesHref({ indexability: [key] }) : null)} />
            <Reasons overview={overview} />
          </div>
        </Section>
        <div className="space-y-9">
          <Section title="Canonical links">
            <DistributionBar label="Pages by canonical link" unit={['page', 'pages']} emptyText="No pages were stored for this analysis."
              distribution={distribution(overview.pages.by_canonical_kind, CANONICAL)} />
          </Section>
          <Section title="robots.txt"><Robots overview={overview} issuesHref={issuesHref} linksHref={linksHref} /></Section>
        </div>
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-x-12 gap-y-9 lg:grid-cols-[minmax(0,1fr)_340px]">
        <Section title={`Non-indexable pages (${nonIndexable})`}
          actions={nonIndexable > 0 && <Link to={pagesHref({ indexability: ['non_indexable'] })} className={`text-sm ${LINK}`}>Open in Pages</Link>}>
          <NonIndexableList projectId={projectId} runId={overview.run.id} pageHref={pageHref} />
        </Section>
        <Section title="Related website issues" description="Noindex, canonical, hreflang and structured-data findings of this analysis.">
          <RelatedIssues overview={overview} issuesHref={issuesHref} />
        </Section>
      </div>
    </div>
  );
}
