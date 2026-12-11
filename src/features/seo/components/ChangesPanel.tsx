import { Sparkles } from 'lucide-react';
import { Button } from '@/src/components/ui/button';
import type { SeoScope } from '@/src/lib/api/seoApi';
import { useCopilot } from '@/src/features/ai/CopilotContext';
import type { SeoChanges } from '@/src/lib/api/seoSchemas';
import { errorMessage } from '@/src/features/audit/useAudit';
import { useCursorPages } from '@/src/features/audit/cursorPages';
import { Pager } from '@/src/features/audit/components/primitives';
import { InlineError, InlineLoading } from '@/src/features/audit/components/states';
import { formatRange } from '../dateRange';
import { delta, formatCount, formatPosition } from '../format';
import { CHANGE_KINDS, type ChangeKindParam } from '../seoParams';
import { useSeoChanges } from '../useSeo';
import type { SeoView } from '../view';
import { Panel } from './Panel';
import { CoverageNote, DeltaText, MeasuredLabel, ToggleChip } from './primitives';

const KIND_LABELS: Record<ChangeKindParam, string> = { losses: 'Losses', gains: 'Gains', new: 'New', lost: 'No longer shown' };
const KIND_EMPTY: Record<ChangeKindParam, string> = {
  losses: 'Nothing received fewer clicks than in the previous period.', gains: 'Nothing received more clicks than in the previous period.',
  new: 'Nothing appeared that had no impressions in the previous period.', lost: 'Nothing that was shown in the previous period disappeared.',
};
const PAGE_SIZE = 25;
const MIN_IMPRESSIONS = 10;

/** The part of the property totals not attributed to any row (anonymized queries and rows below Google's limits). */
export function unattributedShare(data: Pick<SeoChanges, 'dimension' | 'property' | 'row_sums'>): number | null {
  const total = data.property.clicks;
  if (data.dimension !== 'query' || total === null || total <= 0) return null;
  return Math.max(0, total - data.row_sums.current_clicks) / total;
}

function ChangeNotes({ data, scope }: { data: SeoChanges; scope: SeoScope }) {
  const hidden = unattributedShare(data);
  return (
    <div className="space-y-1 text-[12px] leading-4 text-[var(--text-secondary)]">
      <p>
        {formatRange(scope.range.start, scope.range.end)} compared with {formatRange(scope.range.compareStart ?? '', scope.range.compareEnd ?? '')}
        {' '}(equal length, final days only). Rows with at least {data.min_impressions} impressions in either period · {data.counts.unchanged} unchanged.
      </p>
      {!data.comparable && (
        <p className="font-medium text-[var(--text-primary)]">
          Not every day of both periods was collected in full, so “New” and “No longer shown” can include rows that were simply not collected.
        </p>
      )}
      {hidden !== null && hidden > 0 && (
        <p>{Math.round(hidden * 100)}% of the property’s clicks in this period belong to queries Google does not list (anonymized for privacy or below its row limits).</p>
      )}
      <CoverageNote coverage={data.previous_coverage} label="Comparison-period data" />
    </div>
  );
}

function ChangeRows({ data, view, compact }: { data: SeoChanges; view: SeoView; compact: boolean }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[520px] text-[13px]">
        <caption className="sr-only">{data.dimension === 'query' ? 'Queries' : 'Pages'}: {KIND_LABELS[data.kind]}</caption>
        <thead>
          <tr className="border-b border-[var(--border)] text-left text-[12px] text-[var(--text-secondary)]">
            <th scope="col" className="py-2 pr-3 font-medium">{data.dimension === 'query' ? 'Query' : 'Page'}</th>
            <th scope="col" className="px-2 py-2 text-right font-medium">Clicks</th>
            <th scope="col" className="px-2 py-2 text-right font-medium">Impressions</th>
            {!compact && <th scope="col" className="px-2 py-2 text-right font-medium">Position</th>}
          </tr>
        </thead>
        <tbody>
          {data.items.map((item) => (
            <tr key={item.key_hash ?? item.page_key ?? item.key} className="border-b border-[var(--border)] last:border-0">
              <th scope="row" className="max-w-[320px] py-2 pr-3 text-left font-normal">
                <button type="button" className="break-all text-left text-[var(--text-primary)] hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--accent)]"
                  onClick={() => (item.key_hash ? view.update({ query: item.key_hash }) : item.page_key && view.update({ page: item.page_key }))}>
                  <span className={data.dimension === 'page' ? 'font-mono text-[12px]' : undefined}>{item.key}</span>
                </button>
              </th>
              <td className="px-2 py-2 text-right tabular-nums">
                {formatCount(item.current?.clicks ?? null)}<DeltaText className="ml-1.5" value={delta(item.current?.clicks ?? 0, item.previous?.clicks ?? 0, 'count')} />
              </td>
              <td className="px-2 py-2 text-right tabular-nums">
                {formatCount(item.current?.impressions ?? null)}
                <DeltaText className="ml-1.5" value={delta(item.current?.impressions ?? 0, item.previous?.impressions ?? 0, 'count')} />
              </td>
              {!compact && (
                <td className="px-2 py-2 text-right tabular-nums">
                  {formatPosition(item.current?.position)}<DeltaText className="ml-1.5" value={delta(item.current?.position, item.previous?.position, 'position')} />
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Gains, losses, new and lost queries or pages between two equal, final periods (measured, never estimated). */
export function ChangesPanel({ view, scope, compact = false }: { view: SeoView; scope: SeoScope; compact?: boolean }) {
  const kind = view.search.change;
  const dimension = view.search.cdim;
  const pages = useCursorPages(`${kind}:${dimension}`);
  const comparing = scope.range.compareStart !== null;
  const result = useSeoChanges(view.projectId, scope, { dimension, kind, minImpressions: MIN_IMPRESSIONS, cursor: compact ? null : pages.cursor,
    limit: compact ? 5 : PAGE_SIZE }, comparing);
  const data = result.data;
  const copilot = useCopilot();
  const explain = comparing && copilot && (
    <Button size="sm" variant="ghost" className="h-7 px-2" onClick={() => copilot.open(
      'Explain the changes in my Google Search results between the last 28 days and the 28 days before. What likely caused them, and what should I check or do next?')}>
      <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />Explain these changes
    </Button>
  );
  return (
    <Panel title="What changed" label={<><MeasuredLabel>Measured · period comparison</MeasuredLabel>{explain}</>}
      moreHref={compact ? view.href('performance') : undefined} moreLabel={compact ? 'Search Performance' : undefined}>
      {!comparing ? (
        <p className="text-[13px] text-[var(--text-secondary)]">Turn on the comparison with the previous period to see what changed.</p>
      ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <div className="flex gap-1.5" role="group" aria-label="Rows">
              <ToggleChip pressed={dimension === 'query'} onClick={() => view.update({ cdim: 'query' })}>Queries</ToggleChip>
              <ToggleChip pressed={dimension === 'page'} onClick={() => view.update({ cdim: 'page' })}>Pages</ToggleChip>
            </div>
            <span className="mx-1 h-4 w-px bg-[var(--border)]" aria-hidden="true" />
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Change">
              {CHANGE_KINDS.map((option) => (
                <ToggleChip key={option} pressed={kind === option} onClick={() => view.update({ change: option })}>
                  {KIND_LABELS[option]}{data && <>{' '}<span className="tabular-nums text-[var(--text-muted)]">{data.counts[option]}</span></>}
                </ToggleChip>
              ))}
            </div>
          </div>
          {result.isPending ? <InlineLoading label="Loading changes" />
            : result.isError || !data ? <InlineError message={errorMessage(result.error, 'Could not load the changes.')} onRetry={() => void result.refetch()} />
            : (
              <>
                {data.total === 0 ? <p className="text-[13px] text-[var(--text-secondary)]">{KIND_EMPTY[kind]}</p> : <ChangeRows data={data} view={view} compact={compact} />}
                {!compact && data.total > 0 && (
                  <Pager label="Change pages" pageNumber={pages.pageNumber} pageSize={PAGE_SIZE} total={data.total} hasMore={data.has_more}
                    snapshot="final" onPrevious={pages.previous} onNext={() => data.next_cursor && pages.next(data.next_cursor)} />
                )}
                {!compact && <ChangeNotes data={data} scope={scope} />}
                {compact && !data.comparable && <p className="text-[12px] text-[var(--text-secondary)]">Some days are not fully collected; see Search Performance.</p>}
              </>
            )}
        </div>
      )}
    </Panel>
  );
}
