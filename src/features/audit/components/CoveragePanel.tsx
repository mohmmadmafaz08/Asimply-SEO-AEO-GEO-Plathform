import type { AuditOverview } from '@/src/lib/api/auditSchemas';
import { LINK_OUTCOME_GROUPS, type LinkOutcomeGroup } from '../linkOutcomes';
import { distribution, INDEXABILITY, linkDistribution, STATUS_CLASSES } from '../overviewModel';
import { INDEXABILITY_STATES, type IndexabilityState, type PageListFilters, STATUS_CLASSES as PAGE_STATUSES, type StatusClass } from '../pageModel';
import { DistributionBar, Unavailable } from './DistributionBar';

type Props = {
  overview: AuditOverview;
  pagesHref: (filters?: Partial<PageListFilters>) => string;
  linksHref: (groups?: LinkOutcomeGroup[]) => string;
};

const known = <T extends string>(values: readonly T[]) => (key: string): key is T => (values as readonly string[]).includes(key);
const isStatus = known<StatusClass>(PAGE_STATUSES);
const isIndexability = known<IndexabilityState>(INDEXABILITY_STATES);
const isGroup = known<LinkOutcomeGroup>(LINK_OUTCOME_GROUPS);

/**
 * What the crawl observed: HTTP status classes, indexability states and link-check outcomes (exact counts). Each row
 * opens the Pages or Links list filtered to it; keys a newer server adds stay plain text.
 */
export function CoveragePanel({ overview, pagesHref, linksHref }: Props) {
  const links = linkDistribution(overview);
  return (
    <div className="space-y-5">
      <DistributionBar label="HTTP status of analysed pages" unit={['page', 'pages']} emptyText="No pages were stored for this analysis."
        distribution={distribution(overview.pages.by_status_class, STATUS_CLASSES)}
        hrefFor={(key) => (isStatus(key) ? pagesHref({ statuses: [key] }) : null)} />
      <DistributionBar label="Indexability (technical signals, not search engine index status)" unit={['page', 'pages']}
        emptyText="No pages were stored for this analysis." distribution={distribution(overview.pages.by_indexability, INDEXABILITY)}
        hrefFor={(key) => (isIndexability(key) ? pagesHref({ indexability: [key] }) : null)} />
      {links.kind === 'unavailable' ? (
        <Unavailable label="Planned internal link targets by outcome" reason={links.reason} />
      ) : (
        <DistributionBar label="Planned internal link targets by outcome" unit={['link target', 'link targets']} distribution={links.value}
          emptyText="No internal link targets were eligible for checking in this analysis."
          hrefFor={(key) => (isGroup(key) ? linksHref([key]) : null)} />
      )}
      <p className="text-[12px] text-[var(--text-secondary)]">
        A link is called broken only after two 404 or 410 answers at least 30 seconds apart. Restricted access, rate limits, server
        errors and timeouts are never counted as broken.
      </p>
    </div>
  );
}
