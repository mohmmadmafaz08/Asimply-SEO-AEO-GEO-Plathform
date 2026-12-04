import type { ReactNode } from 'react';
import { AlertTriangle } from 'lucide-react';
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

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex gap-1.5">
      <dt className="text-[var(--text-secondary)]">{label}</dt>
      <dd className="tabular-nums font-medium text-[var(--text-primary)]">{children}</dd>
    </div>
  );
}

/**
 * Analysis coverage in one block: the run's facts, warnings that qualify the figures, and what was stored (fetched,
 * not fetched, skipped; page and site-wide findings; limitations kept apart from website issues).
 */
export function CoverageSummary({ overview }: { overview: AuditOverview }) {
  const { run, counts, pages } = overview;
  const warnings = coverageWarnings(overview);
  const skipped = skippedPages(overview);
  return (
    <section aria-label="Analysis coverage" className="overflow-hidden rounded-[8px] border border-[var(--border)] bg-[var(--surface-subtle)] text-[12px]">
      {warnings.length > 0 && (
        <div role="note" className="flex gap-2 border-b border-[var(--border)] bg-[var(--medium-soft)] px-3.5 py-2 text-[var(--text-primary)]">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--text-primary)]" aria-hidden="true" />
          <ul className="space-y-0.5">{warnings.map((warning) => <li key={warning}>{warning}</li>)}</ul>
        </div>
      )}
      <div className="space-y-1.5 px-3.5 py-2.5">
        <RunStrip run={run} />
        <dl aria-label="What was stored" className="flex flex-wrap gap-x-5 gap-y-1">
          <Fact label="Pages fetched">{pages.fetched.toLocaleString('en')}</Fact>
          <Fact label="Not fetched">{pages.failed.toLocaleString('en')}</Fact>
          <Fact label="Skipped">{skipped.kind === 'measured' ? skipped.value.toLocaleString('en') : 'Not available'}</Fact>
          {run.scope === 'site' && <Fact label="Page findings">{counts.page_findings.toLocaleString('en')}</Fact>}
          {run.scope === 'site' && <Fact label="Site-wide findings">{counts.site_findings.toLocaleString('en')}</Fact>}
          <Fact label="Analysis limitations">{counts.limitations > 0 ? `${counts.limitations.toLocaleString('en')} (listed apart from website issues)` : '0'}</Fact>
        </dl>
      </div>
    </section>
  );
}
