import type { AuditOverview } from '@/src/lib/api/auditSchemas';
import { distribution, INDEXABILITY, linkDistribution, STATUS_CLASSES } from '../overviewModel';
import { DistributionBar, Unavailable } from './DistributionBar';

/** What the crawl observed: HTTP status classes, indexability states and link-check outcomes (exact counts). */
export function CoveragePanel({ overview }: { overview: AuditOverview }) {
  const links = linkDistribution(overview);
  return (
    <div className="space-y-5">
      <DistributionBar label="HTTP status of analysed pages" unit={['page', 'pages']} emptyText="No pages were stored for this analysis."
        distribution={distribution(overview.pages.by_status_class, STATUS_CLASSES)} />
      <DistributionBar label="Indexability (technical signals, not search engine index status)" unit={['page', 'pages']}
        emptyText="No pages were stored for this analysis." distribution={distribution(overview.pages.by_indexability, INDEXABILITY)} />
      {links.kind === 'unavailable' ? (
        <Unavailable label="Internal link checks" reason={links.reason} />
      ) : (
        <DistributionBar label="Internal link checks" unit={['link target', 'link targets']} distribution={links.value}
          emptyText="No internal link targets were eligible for checking in this analysis." />
      )}
      <p className="text-[12px] text-[var(--text-secondary)]">
        A link is called broken only after two 404 or 410 answers at least 30 seconds apart. Restricted access, rate limits, server
        errors and timeouts are never counted as broken.
      </p>
    </div>
  );
}
