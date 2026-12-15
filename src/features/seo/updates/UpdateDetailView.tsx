import { ArrowLeft, ExternalLink } from 'lucide-react';
import { StatusText } from '@/src/components/shared/Dot';
import type { UpdateDetail, UpdateList } from '@/src/lib/api/updatesSchemas';
import { formatDateTime } from '@/src/lib/utils';
import { errorMessage } from '@/src/features/audit/useAudit';
import { InlineError, InlineLoading } from '@/src/features/audit/components/states';
import type { SeoView } from '../view';
import { formatDay, formatRange } from '../dateRange';
import { UPDATE_AREAS, type UpdateArea } from '../seoParams';
import { Segmented } from '../components/primitives';
import { KIND_LABELS, OUTCOME_LABELS, OUTCOME_TONES, REVISED_SINCE, stageText } from './format';
import { ImpactArea } from './ImpactArea';
import { InvestigationArea } from './InvestigationArea';
import { RecoveryArea } from './RecoveryArea';
import { useSearchUpdate } from './useUpdates';

const AREA_LABELS: Record<UpdateArea, string> = { impact: 'Impact', investigation: 'Investigation', recovery: 'Recovery plan' };

/** What Google published, unchanged: dates, status, its own posts, and every revision Asimply recorded. */
function OfficialRecord({ detail }: { detail: UpdateDetail }) {
  const u = detail.update;
  return (
    <details className="rounded-lg border border-line px-4 py-3 text-sm">
      <summary className="cursor-pointer font-medium text-primary">Google&apos;s announcement ({u.posts.length} post{u.posts.length === 1 ? '' : 's'})</summary>
      <div className="mt-3 space-y-3">
        <ul className="space-y-2">
          {u.posts.map((post, index) => (
            <li key={`${post.at}-${index}`} className="space-y-0.5">
              <p className="text-xs text-muted">{formatDateTime(post.at)}</p>
              <p className="whitespace-pre-line text-secondary">{post.text}</p>
            </li>
          ))}
        </ul>
        {detail.revisions.length > 1 && (
          <p className="text-xs text-muted">
            Revisions recorded by Asimply: {detail.revisions.map((r) => `${r.revision} (${formatDateTime(r.recorded_at)}${r.changed.length && r.revision > 1 ? `: ${r.changed.join(', ')}` : ''})`).join('; ')}.
          </p>
        )}
        <p className="text-xs text-muted">First seen {formatDateTime(u.first_seen_at)} · last confirmed in the feed {formatDateTime(u.last_seen_at)}.</p>
      </div>
    </details>
  );
}

export function UpdateDetailView({ view, updateId, list }: { view: SeoView; updateId: string; list: UpdateList }) {
  const result = useSearchUpdate(view.projectId, updateId);
  const summary = list.updates.find((item) => item.id === updateId);
  const back = (
    <button type="button" onClick={() => view.update({ update: null, area: null })}
      className="inline-flex items-center gap-1 text-sm font-medium text-accent hover:underline">
      <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />All updates
    </button>
  );
  if (result.isPending) return <div className="space-y-4">{back}<InlineLoading label="Loading the update" /></div>;
  if (result.isError) return <div className="space-y-4">{back}<InlineError message={errorMessage(result.error, 'Could not load the update.')} onRetry={() => void result.refetch()} /></div>;
  const detail = result.data;
  if (!detail) return <div className="space-y-4">{back}<p className="text-sm text-secondary">This update does not exist.</p></div>;
  const u = detail.update;
  const a = detail.assessment;
  return (
    <article className="space-y-6" aria-labelledby="update-title">
      {back}
      <header className="space-y-2">
        <h2 id="update-title" className="text-lg font-semibold text-primary">{u.title}</h2>
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-secondary">
          <span>{KIND_LABELS[u.kind]}</span>
          <span>{u.end_date ? formatRange(u.start_date, u.end_date) : `Since ${formatDay(u.start_date)}`} (Pacific dates)</span>
          <span>{u.status === 'ongoing' ? 'Rolling out according to Google' : 'Completed according to Google'}</span>
          {a && <StatusText tone={OUTCOME_TONES[a.outcome]}>{OUTCOME_LABELS[a.outcome]}{stageText(a.outcome, a.stage) ? ` · ${stageText(a.outcome, a.stage)}` : ''}</StatusText>}
        </p>
        <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
          <a href={u.source_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-accent hover:underline">
            Search Status Dashboard<ExternalLink className="h-3 w-3" aria-hidden="true" /><span className="sr-only">(opens in a new tab)</span></a>
          {u.docs_url && <a href={u.docs_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-accent hover:underline">
            Google&apos;s guidance<ExternalLink className="h-3 w-3" aria-hidden="true" /><span className="sr-only">(opens in a new tab)</span></a>}
        </p>
        {summary?.assessment === null && <p className="text-sm text-secondary">Not assessed for this project yet. Assessments run after each Search Console synchronization.</p>}
        {a && a.update_revision < u.revision && <p role="note" className="text-sm text-secondary">{REVISED_SINCE}</p>}
      </header>
      <OfficialRecord detail={detail} />
      <Segmented label="Update area" value={view.search.area} onChange={(next) => view.update({ area: next })}
        options={UPDATE_AREAS.map((id) => ({ id, label: AREA_LABELS[id] }))} />
      {view.search.area === 'impact' ? <ImpactArea view={view} detail={detail} />
        : view.search.area === 'investigation' ? <InvestigationArea view={view} detail={detail} />
        : <RecoveryArea view={view} detail={detail} />}
    </article>
  );
}
