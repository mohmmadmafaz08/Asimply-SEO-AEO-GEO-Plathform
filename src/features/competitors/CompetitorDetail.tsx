import { StatusText } from '@/src/components/shared/Dot';
import type { CompetitorSite } from '@/src/lib/api/competitorSchemas';
import { formatDateTime } from '@/src/lib/utils';
import { errorMessage } from '@/src/features/audit/useAudit';
import { DetailSection, PageUrl } from '@/src/features/audit/components/primitives';
import { InlineError, InlineLoading } from '@/src/features/audit/components/states';
import { DetailSheet } from '@/src/features/seo/details/shared';
import { comparisonText, OUTCOME_LABELS, PAGE_KIND_LABELS, RELEVANCE_LABELS, SOURCE_LABELS, STOP_LABELS } from './format';
import { useCompetitorSite } from './useCompetitors';
import type { CompetitorView } from './view';

const ROBOTS: Record<string, string> = { found: 'robots.txt found and followed', not_found: 'No robots.txt, so public pages are allowed', error: 'robots.txt could not be read' };

function Latest({ latest }: { latest: NonNullable<CompetitorSite['latest']> }) {
  return (
    <DetailSection title="Pages in the latest reading">
      <p className="text-sm text-secondary">
        {formatDateTime(latest.crawled_at)} · {STOP_LABELS[latest.stop_reason] ?? latest.stop_reason}.
        {latest.robots && ` ${ROBOTS[latest.robots.status] ?? ''}.`}
        {latest.sitemap && (latest.sitemap.files_fetched === 0 ? ' No sitemap was found, so only the homepage could be chosen.'
          : ` ${latest.sitemap.candidates}${latest.sitemap.listed_complete ? '' : '+'} other pages listed in the sitemap.`)}
      </p>
      {latest.pages.length === 0 ? <p className="text-sm text-secondary">No page was requested.</p> : (
        <ul className="divide-y divide-line rounded-lg border border-line">
          {latest.pages.map((page, index) => (
            <li key={`${page.url}-${index}`} className="space-y-0.5 px-4 py-2.5 text-sm">
              <p className="flex flex-wrap items-baseline justify-between gap-x-3">
                <span className="min-w-0 break-words text-primary">{page.title ?? page.h1 ?? (page.outcome === 'ok' ? 'No title' : 'Not read')}</span>
                <span className="text-xs text-muted">{PAGE_KIND_LABELS[page.kind] ?? page.kind}</span>
              </p>
              <PageUrl url={page.url} />
              {page.outcome !== 'ok' && <p className="text-xs text-secondary">{OUTCOME_LABELS[page.outcome] ?? 'Not read'}{page.http_status ? ` (${page.http_status})` : ''}</p>}
            </li>
          ))}
        </ul>
      )}
    </DetailSection>
  );
}

/** One competitor (?site=<id>, over any area): what was read, when, and how the readings compare. */
export function CompetitorDetail({ view }: { view: CompetitorView }) {
  const id = view.search.site;
  const competitor = view.overview.competitors.find((item) => item.id === id) ?? null;
  const result = useCompetitorSite(view.projectId, competitor ? id : null);
  return (
    <DetailSheet open={id !== null} onClose={() => view.update({ site: null })} title={competitor ? competitor.name ?? competitor.domain : 'Competitor not found'}
      subtitle={competitor && <span>{competitor.domain} · {RELEVANCE_LABELS[competitor.relevance]} · {SOURCE_LABELS[competitor.source]}</span>}>
      {!competitor ? <p className="text-sm text-secondary">This competitor is not on the list of this project.</p>
        : result.isPending ? <InlineLoading label="Loading competitor" />
        : result.isError ? <InlineError message={errorMessage(result.error, 'Could not load the competitor.')} onRetry={() => void result.refetch()} />
        : !result.data?.latest ? <p className="text-sm text-secondary">This website has not been read yet. Start an analysis to read its public pages.</p>
        : (
          <>
            {competitor.note && <DetailSection title="Your note"><p className="break-words text-sm text-secondary">{competitor.note}</p></DetailSection>}
            <Latest latest={result.data.latest} />
            <DetailSection title="Previous readings">
              <ol className="space-y-2.5 border-l border-line pl-4 text-sm">
                {result.data.history.map((entry) => (
                  <li key={entry.run_id} className="space-y-0.5">
                    <p className="flex flex-wrap items-center gap-x-3 text-primary">{formatDateTime(entry.crawled_at)}
                      <StatusText tone={entry.usable ? 'success' : 'medium'}>{entry.usable ? `${entry.pages_read} page${entry.pages_read === 1 ? '' : 's'} read` : STOP_LABELS[entry.stop_reason] ?? 'Could not be read'}</StatusText></p>
                    {entry.usable && <p className="text-xs text-secondary">{comparisonText(entry.comparison)}</p>}
                  </li>
                ))}
              </ol>
            </DetailSection>
          </>
        )}
    </DetailSheet>
  );
}
