import type { AuditOverview } from '@/src/lib/api/auditSchemas';
import { limitationLines, rulesNotEvaluated } from '../overviewModel';
import { ruleName } from '../ruleCatalog';

/** What this analysis could not assess: skipped and failed pages, unconcluded checks, rules that did not run. */
export function LimitationsPanel({ overview }: { overview: AuditOverview }) {
  if (overview.run.scope === 'homepage') {
    return (
      <p className="text-[13px] text-[var(--text-secondary)]">
        Only the homepage was analysed. Other pages, internal links, duplicates, sitemaps and language alternates were not checked.
      </p>
    );
  }
  if (!overview.summary) {
    return (
      <p className="text-[13px] text-[var(--text-secondary)]">
        Not available: this analysis did not reach its final summary, so skipped pages and rule coverage were not recorded.
      </p>
    );
  }
  const lines = limitationLines(overview);
  const gaps = rulesNotEvaluated(overview);
  if (lines.length === 0 && gaps.length === 0) {
    return <p className="text-[13px] text-[var(--text-secondary)]">No crawl limitations were recorded for this analysis.</p>;
  }
  return (
    <div className="space-y-3 text-[13px]">
      {lines.length > 0 && (
        <ul className="space-y-1.5" aria-label="Crawl limitations">
          {lines.map((line) => (
            <li key={line.key} className="flex items-start justify-between gap-3">
              <span className="text-[var(--text-secondary)]">{line.label}</span>
              {line.count !== null && <span className="tabular-nums font-medium text-[var(--text-primary)]">{line.count.toLocaleString('en')}</span>}
            </li>
          ))}
        </ul>
      )}
      {gaps.length > 0 && (
        <div className="space-y-1">
          <p className="font-medium text-[var(--text-primary)]">Checks that did not run</p>
          <ul className="space-y-1" aria-label="Checks that did not run">
            {gaps.map((gap) => (
              <li key={gap.ruleId} className="text-[var(--text-secondary)]">{ruleName(gap.ruleId) ?? gap.ruleId}: {gap.reason}.</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
