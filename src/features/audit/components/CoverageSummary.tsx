import { MetaList } from '@/src/components/shared/MetaList';
import { Notice } from '@/src/components/shared/Notice';
import type { AuditOverview } from '@/src/lib/api/auditSchemas';
import { skippedPages } from '../overviewModel';
import { RunStrip } from './RunStrip';

const plural = (count: number, one: string, many: string) => `${count.toLocaleString('en')} ${count === 1 ? one : many}`;

/** Warnings that change how every figure below reads. Always visible (never collapsed). */
export function coverageWarnings(overview: AuditOverview): string[] {
  const warnings: string[] = [];
  if (overview.run.partial) {
    warnings.push('Partial analysis: not every page of the website was crawled (page, time or budget limits). Results cover the crawled pages only.');
  }
  if (overview.pages.failed > 0) {
    warnings.push(`${plural(overview.pages.failed, 'page', 'pages')} could not be fetched; ${overview.pages.failed === 1 ? 'its' : 'their'} content was not checked.`);
  }
  return warnings;
}

/**
 * Analysis coverage in one block: warnings that qualify the figures, the run's facts, and what was stored (fetched,
 * not fetched, skipped; page and site-wide findings; limitations kept apart from website issues).
 */
export function CoverageSummary({ overview }: { overview: AuditOverview }) {
  const { run, counts, pages } = overview;
  const warnings = coverageWarnings(overview);
  const skipped = skippedPages(overview);
  const count = (value: number) => value.toLocaleString('en');
  return (
    <section aria-label="Analysis coverage" className="space-y-2">
      {warnings.length > 0 && (
        <Notice tone="warning" role="note">
          <ul className="space-y-0.5 text-primary">{warnings.map((warning) => <li key={warning}>{warning}</li>)}</ul>
        </Notice>
      )}
      <RunStrip run={run} />
      <MetaList label="What was stored" items={[
        { label: 'Pages fetched', value: count(pages.fetched) },
        { label: 'Not fetched', value: count(pages.failed) },
        { label: 'Skipped', value: skipped.kind === 'measured' ? count(skipped.value) : 'Not available' },
        ...(run.scope === 'site' ? [
          { label: 'Page findings', value: count(counts.page_findings) },
          { label: 'Site-wide findings', value: count(counts.site_findings) },
        ] : []),
        { label: 'Analysis limitations', value: counts.limitations > 0 ? `${count(counts.limitations)} (listed apart from website issues)` : '0' },
      ]} />
    </section>
  );
}
