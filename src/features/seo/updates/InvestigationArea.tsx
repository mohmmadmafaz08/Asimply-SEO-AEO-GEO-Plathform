import { Link } from 'react-router-dom';
import { LEVELS, type UpdateDetail } from '@/src/lib/api/updatesSchemas';
import { DetailSection } from '@/src/features/audit/components/primitives';
import { CompetitorContext } from '@/src/features/competitors/CompetitorContext';
import type { SeoView } from '../view';
import { addDays } from '../dateRange';
import { LEVEL_HELP, LEVEL_LABELS } from './format';

const DIGEST = /^[0-9a-f]{64}$/;
const CATEGORY_LABELS: Record<string, string> = { technical: 'Technical', indexing: 'Indexing', website_change: 'Website changes',
  content_intent: 'Content and intent', external_demand: 'Demand and external factors' };

/**
 * Deterministic evidence about one assessed update, grouped by what kind of statement each item is. Asimply does not
 * attribute a cause: competitors, backlinks, penalties and ranking factors are listed as not measured, never asserted.
 */
export function InvestigationArea({ view, detail }: { view: SeoView; detail: UpdateDetail }) {
  const items = detail.assessment?.result.investigation?.items ?? [];
  if (!detail.assessment) return <p className="text-sm text-secondary">The investigation is built with the assessment, which has not run yet.</p>;
  if (items.length === 0) {
    return <p className="text-sm text-secondary">There is nothing to investigate: {detail.assessment.detail ?? 'no comparison was possible.'}</p>;
  }
  return (
    <div className="space-y-8">
      <p className="text-sm text-secondary">
        What the data shows around this update, and what it cannot show. Coinciding with the update is not the same as being caused by it.
      </p>
      {LEVELS.map((level) => {
        const group = items.filter((item) => item.level === level);
        if (group.length === 0) return null;
        return (
          <DetailSection key={level} title={`${LEVEL_LABELS[level]} (${group.length})`}>
            <p className="text-xs text-muted">{LEVEL_HELP[level]}</p>
            <ul className="space-y-3">
              {group.map((item) => (
                <li key={item.key} className="space-y-1.5 rounded-lg border border-line px-4 py-3 text-sm">
                  <p className="font-medium text-primary">{item.title}</p>
                  <p className="text-secondary">{item.detail}</p>
                  {item.pages && item.pages.length > 0 && (
                    <ul className="flex flex-wrap gap-x-3 gap-y-1 text-xs">
                      {item.pages.map((page, index) => (
                        <li key={`${page.page_key}-${index}`}>
                          {page.page_key && DIGEST.test(page.page_key)
                            ? <Link className="break-all text-accent hover:underline" to={view.href('pages', { page: page.page_key })}>{page.page ?? 'Page'}</Link>
                            : <span className="break-all text-secondary">{page.page ?? 'Page'}</span>}
                        </li>
                      ))}
                    </ul>
                  )}
                  <dl className="grid gap-x-4 gap-y-1 text-xs sm:grid-cols-[auto_1fr]">
                    <dt className="text-muted">Source</dt><dd className="text-secondary">{item.source} · {CATEGORY_LABELS[item.category] ?? item.category}</dd>
                    <dt className="text-muted">Why it matters</dt><dd className="text-secondary">{item.relevance}</dd>
                    <dt className="text-muted">Limitations</dt><dd className="text-secondary">{item.limitations}</dd>
                  </dl>
                </li>
              ))}
            </ul>
          </DetailSection>
        );
      })}
      {/* The same 28 days before and after that a final assessment compares. */}
      <CompetitorContext projectId={view.projectId} start={addDays(detail.update.start_date, -28)} end={addDays(detail.update.end_date ?? detail.update.start_date, 28)} />
    </div>
  );
}
