import { RefreshCw } from 'lucide-react';
import type { SeoInspection } from '@/src/lib/api/seoSchemas';
import { Button } from '@/src/components/ui/button';
import { formatDateTime } from '@/src/lib/utils';
import { errorMessage } from '@/src/features/audit/useAudit';
import { DetailRow, DetailSection } from '@/src/features/audit/components/primitives';
import { GSC_ERROR_TEXT } from '../format';
import { useInspectPage } from '../useSeo';
import { isConnected, type SeoView } from '../view';

const VERDICT_TEXT: Record<string, string> = {
  PASS: 'Indexed (Google reports the URL is on Google)', PARTIAL: 'Indexed with issues', FAIL: 'Not indexed (error)',
  NEUTRAL: 'Not indexed (excluded)', VERDICT_UNSPECIFIED: 'Unknown',
};
const CACHE_HOURS = 24;

/** Google's enum values in plain words (for example INDEXING_ALLOWED → Indexing allowed). */
export function googleState(value: string | null): string {
  if (!value) return 'Not reported';
  const text = value.toLowerCase().replace(/_/g, ' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function InspectionRows({ inspection }: { inspection: SeoInspection }) {
  return (
    <dl>
      <DetailRow label="Google verdict">{inspection.verdict ? VERDICT_TEXT[inspection.verdict] ?? googleState(inspection.verdict) : 'Not reported'}</DetailRow>
      <DetailRow label="Coverage">{inspection.coverage_state ?? 'Not reported'}</DetailRow>
      <DetailRow label="Indexing allowed">{googleState(inspection.indexing_state)}</DetailRow>
      <DetailRow label="robots.txt">{googleState(inspection.robots_txt_state)}</DetailRow>
      <DetailRow label="Page fetch">{googleState(inspection.page_fetch_state)}</DetailRow>
      <DetailRow label="Crawled as">{googleState(inspection.crawled_as)}</DetailRow>
      <DetailRow label="Last crawl">{inspection.last_crawl_time ? formatDateTime(inspection.last_crawl_time) : 'Not reported'}</DetailRow>
      <DetailRow label="Google-selected canonical"><span className="break-all font-mono text-[12px]">{inspection.google_canonical ?? 'Not reported'}</span></DetailRow>
      <DetailRow label="Declared canonical"><span className="break-all font-mono text-[12px]">{inspection.user_canonical ?? 'Not reported'}</span></DetailRow>
      <DetailRow label="Canonicals match">{inspection.canonical_match === null ? 'Not comparable' : inspection.canonical_match ? 'Yes' : 'No'}</DetailRow>
    </dl>
  );
}

/**
 * Google URL Inspection for one page: Google's own report (stored, cached for 24 hours), never mixed with Asimply's
 * indexability findings. Each request counts against a quota of 100 per project a day.
 */
export function GoogleIndexing({ view, pageKey, inspection }: { view: SeoView; pageKey: string; inspection: SeoInspection | null }) {
  const inspect = useInspectPage(view.projectId);
  const connected = isConnected(view.status);
  const fresh = inspection !== null && Date.now() - Date.parse(inspection.inspected_at) < CACHE_HOURS * 3_600_000;
  const error = inspection?.last_error_code ?? null;
  return (
    <DetailSection title="Google indexing (URL Inspection)">
      <p className="text-[12px] leading-4 text-[var(--text-secondary)]">
        Reported by Google for the selected Search Console property. It can differ from the Website Audit, which reflects the page when Asimply crawled it.
      </p>
      {inspection ? (
        <>
          <InspectionRows inspection={inspection} />
          <p className="text-[12px] text-[var(--text-secondary)]">Inspected {formatDateTime(inspection.inspected_at)} · property {inspection.property_url}</p>
        </>
      ) : <p className="text-[13px] text-[var(--text-secondary)]">This page has not been inspected in Google yet.</p>}
      {error && (
        <p className="text-[12px] text-[var(--critical)]">
          The last inspection failed{inspection?.last_error_at ? ` (${formatDateTime(inspection.last_error_at)})` : ''}: {GSC_ERROR_TEXT[error] ?? error}
        </p>
      )}
      {!connected ? <p className="text-[12px] text-[var(--text-secondary)]">Connect Search Console and select a property to inspect URLs.</p>
        : view.canEdit ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="outline" disabled={inspect.isPending} onClick={() => inspect.mutate({ pageKey, force: fresh })}>
              <RefreshCw className={inspect.isPending ? 'h-3.5 w-3.5 animate-spin' : 'h-3.5 w-3.5'} aria-hidden="true" />
              {inspect.isPending ? 'Inspecting…' : inspection ? 'Inspect again' : 'Inspect in Google'}
            </Button>
            <span className="text-[12px] text-[var(--text-secondary)]">Results are reused for 24 hours (1 hour when inspected again); at most 100 requests per project a day.</span>
            {inspect.data?.cached && <span role="status" className="text-[12px] text-[var(--text-secondary)]">A recent result was reused; no request was made.</span>}
          </div>
        ) : <p className="text-[12px] text-[var(--text-secondary)]">An owner, admin or editor can request an inspection.</p>}
      {inspect.error && <p role="alert" className="text-[12px] text-[var(--critical)]">{errorMessage(inspect.error, 'Could not inspect the URL in Google.')}</p>}
    </DetailSection>
  );
}
