import type { ReactNode } from 'react';
import type { AuditPageDetail } from '@/src/lib/api/auditSchemas';
import { formatDateTime } from '@/src/lib/utils';
import { ATTRIBUTION_LABELS } from '../model';
import {
  CANONICAL_LABELS, INDEXABILITY_LABELS, INDEXABILITY_NOTE, type IndexabilityState, indexabilityReason, type ObservationState,
  observationState, WORD_SOURCE_LABELS,
} from '../pageModel';
import { ObservedValue } from './ObservedValue';
import { DetailRow, DetailSection, PageUrl } from './primitives';

type Page = AuditPageDetail;
export const pageState = (page: Page, family: string): ObservationState => observationState(page.signal_status, page.fetch_status === 'failed', family);
const muted = (text: string) => <span className="text-[var(--text-secondary)]">{text}</span>;
const isAttribution = (value: string | null): value is keyof typeof ATTRIBUTION_LABELS => value !== null && value in ATTRIBUTION_LABELS;

export function FetchSection({ page }: { page: Page }) {
  const failed = page.fetch_status === 'failed';
  return (
    <DetailSection title="Fetch">
      <dl>
        <DetailRow label="Requested URL"><PageUrl url={page.url} /></DetailRow>
        <DetailRow label="HTTP status">
          {failed ? <>Not fetched <span className="font-mono text-[12px]">({page.fetch_error_code ?? 'error'})</span></> : page.http_status ?? muted('Not reported')}
        </DetailRow>
        {failed && (
          <DetailRow label="Cause">{isAttribution(page.failure_attribution) ? ATTRIBUTION_LABELS[page.failure_attribution] : muted('Not recorded')}</DetailRow>
        )}
        <DetailRow label="Final URL">{page.final_url ? <PageUrl url={page.final_url} /> : muted('Not reported')}</DetailRow>
        <DetailRow label="Redirects">
          {page.redirect_chain === null ? <ObservedValue state={pageState(page, 'redirects') === 'measured' ? 'not_checked' : pageState(page, 'redirects')}>{null}</ObservedValue>
            : page.redirect_chain.length === 0 ? 'None'
            : (
              <ol className="space-y-1" aria-label="Redirect chain">
                {page.redirect_chain.map((hop, index) => (
                  <li key={index} className="flex gap-2"><span className="w-9 shrink-0 tabular-nums">{hop.status ?? '—'}</span><PageUrl url={hop.url} /></li>
                ))}
              </ol>
            )}
        </DetailRow>
        <DetailRow label="Click depth">{page.depth ?? muted('Not recorded')}</DetailRow>
        <DetailRow label="In the sitemap">{page.in_sitemap ? 'Yes' : 'No'}</DetailRow>
        <DetailRow label="Fetched">{formatDateTime(page.fetched_at)}</DetailRow>
      </dl>
    </DetailSection>
  );
}

function TextWithCount({ value, state }: { value: string | null; state: ObservationState }) {
  return (
    <ObservedValue state={state}>
      {value === null ? muted('Not found') : (
        <span><span className="break-words">{value}</span><span className="ml-2 whitespace-nowrap text-[12px] text-[var(--text-secondary)]">{value.length} characters</span></span>
      )}
    </ObservedValue>
  );
}

export function MetadataSection({ page }: { page: Page }) {
  const head = pageState(page, 'rendered_head');
  return (
    <DetailSection title="Metadata">
      <dl>
        <DetailRow label="Title"><TextWithCount value={page.title} state={head} /></DetailRow>
        <DetailRow label="Meta description"><TextWithCount value={page.meta_description} state={head} /></DetailRow>
        <DetailRow label="Language (lang)"><ObservedValue state={head}>{page.lang ?? muted(page.signal_status === null ? 'Not checked' : 'Not declared')}</ObservedValue></DetailRow>
      </dl>
    </DetailSection>
  );
}

export function IndexabilitySection({ page }: { page: Page }) {
  const state = (page.indexability ?? 'not_collected') as IndexabilityState;
  const reasons = page.indexability_reasons ?? [];
  return (
    <DetailSection title="Indexability and canonical">
      <dl>
        <DetailRow label="Indexability">{INDEXABILITY_LABELS[state] ?? state}</DetailRow>
        {reasons.length > 0 && (
          <DetailRow label="Reasons">
            <ul className="list-disc space-y-0.5 pl-4">{reasons.map((reason) => <li key={reason}>{indexabilityReason(reason)}</li>)}</ul>
          </DetailRow>
        )}
        <DetailRow label="Canonical link">
          {page.canonical_kind === null ? <ObservedValue state="not_checked">{null}</ObservedValue> : (
            <span className="space-y-1">
              <span className="block">{CANONICAL_LABELS[page.canonical_kind] ?? page.canonical_kind}</span>
              {page.canonical_url && <PageUrl url={page.canonical_url} />}
            </span>
          )}
        </DetailRow>
      </dl>
      <p className="text-[12px] text-[var(--text-secondary)]">{INDEXABILITY_NOTE}</p>
    </DetailSection>
  );
}

export function LinksSection({ page, inlinks }: { page: Page; inlinks: ReactNode }) {
  const links = pageState(page, 'links');
  return (
    <DetailSection title="Links">
      <dl>
        <DetailRow label="Internal links on the page"><ObservedValue state={links}>{page.internal_link_count}</ObservedValue></DetailRow>
        <DetailRow label="External links on the page"><ObservedValue state={links}>{page.external_link_count}</ObservedValue></DetailRow>
        <DetailRow label="Pages linking here">{page.inlinks_internal ?? <ObservedValue state="not_checked">{null}</ObservedValue>}</DetailRow>
      </dl>
      {page.inlinks_internal !== null && page.inlinks_internal > 0 && inlinks}
      <p className="text-[12px] text-[var(--text-secondary)]">
        Only pages fetched in this analysis are counted. Link targets are stored for link checks; their addresses are not shown here.
      </p>
    </DetailSection>
  );
}

export function ContentSection({ page }: { page: Page }) {
  const source = page.word_count_source;
  const state = pageState(page, 'content');
  return (
    <DetailSection title="Content">
      <dl>
        <DetailRow label="Words in main content">
          <ObservedValue state={state}>{source === 'html' || page.signal_status === null ? page.word_count : muted('Not measured')}</ObservedValue>
        </DetailRow>
        <DetailRow label="Source">{source ? WORD_SOURCE_LABELS[source] ?? source : muted(page.signal_status === null ? 'Rendered page text (homepage analysis)' : 'Not recorded')}</DetailRow>
      </dl>
    </DetailSection>
  );
}
