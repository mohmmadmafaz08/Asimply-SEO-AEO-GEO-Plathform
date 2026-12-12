import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { SeoPerformance, SeoStatus } from '@/src/lib/api/seoSchemas';
import { Section } from '@/src/components/shared/Section';
import { formatRange } from '../dateRange';
import type { SeoView } from '../view';
import { KpiTiles } from './KpiTiles';
import { LazyTrendChart } from './LazyTrendChart';
import { MeasuredLabel } from './primitives';

/** Days were collected and Google reported no impression: a real zero, unlike data that is missing. */
export function isUnseen(performance: SeoPerformance | undefined): boolean {
  return Boolean(performance && performance.current.days_fetched > 0 && performance.current.impressions === 0);
}

/** What Google's URL Inspection says about the inspected pages, in one sentence. */
export function indexingSummary(inspections: SeoStatus['inspections']): string | null {
  if (!inspections || inspections.total === 0) return null;
  const indexed = inspections.by_verdict.PASS ?? 0;
  if (inspections.total === 1) return `Google’s URL Inspection reports the one page checked so far as ${indexed === 1 ? 'indexed' : 'not indexed'}.`;
  return `Google’s URL Inspection reports ${indexed === 0 ? 'none' : indexed} of the ${inspections.total} pages checked as indexed.`;
}

function collectedText({ current }: SeoPerformance): string {
  return current.days_fetched >= current.days_in_range
    ? `All ${current.days_in_range} days were collected, so this is a real zero and not missing data.`
    : `${current.days_fetched} of ${current.days_in_range} days were collected; the other days are not known yet.`;
}

/** Replaces the headline chart while Google shows the site to nobody. The empty numbers stay one click away. */
export function NoVisibility({ view, performance }: { view: SeoView; performance: SeoPerformance }) {
  const [open, setOpen] = useState(false);
  const { start, end } = performance.current;
  const indexing = indexingSummary(view.status.inspections);
  return (
    <Section title="Search visibility" meta={<MeasuredLabel />}>
      <div className="max-w-3xl space-y-2">
        <p className="text-lg font-semibold text-primary">Google did not show this website in web search in this period.</p>
        <p className="text-sm text-secondary">
          No impressions from {formatRange(start, end)}. {collectedText(performance)}{' '}
          {indexing ?? (
            <>No page has been checked in Google yet. <Link to={view.href('pages')} className="text-accent underline underline-offset-2">Open a page</Link> to inspect it.</>
          )}
        </p>
        <p className="text-sm text-secondary">
          Clicks, impressions and positions appear here once Google has indexed your pages and shown them. Everything below works without search traffic: it comes from
          your Website Audit, Google’s indexing report and your business context.
        </p>
      </div>
      <details className="mt-4" onToggle={(event) => setOpen(event.currentTarget.open)}>
        <summary className="w-fit text-sm font-medium text-secondary hover:text-primary">Show the search performance numbers</summary>
        {open && <div className="mt-4 space-y-4"><KpiTiles performance={performance} /><LazyTrendChart performance={performance} /></div>}
      </details>
    </Section>
  );
}
