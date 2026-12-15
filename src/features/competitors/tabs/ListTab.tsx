import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ConfirmDialog } from '@/src/components/shared/ConfirmDialog';
import { StatusText } from '@/src/components/shared/Dot';
import { Section } from '@/src/components/shared/Section';
import { EmptyState } from '@/src/components/shared/States';
import { Button } from '@/src/components/ui/button';
import { type Competitor, FREQUENCIES } from '@/src/lib/api/competitorSchemas';
import { formatDateTime } from '@/src/lib/utils';
import { errorMessage } from '@/src/features/audit/useAudit';
import { Segmented } from '@/src/features/seo/components/primitives';
import { Suggestions } from '../components/Suggestions';
import { analysisStatus, FREQUENCY_LABELS, MAX_COMPETITORS, RELEVANCE_LABELS, RUN_LABELS, RUN_TONES, runText, SOURCE_LABELS } from '../format';
import { useRemoveCompetitor, useSaveSchedule } from '../useCompetitors';
import type { CompetitorView } from '../view';

function CompetitorRow({ view, item, onRemove }: { view: CompetitorView; item: Competitor; onRemove: () => void }) {
  const status = analysisStatus(item);
  return (
    <li className="flex flex-col gap-3 px-4 py-3 text-sm lg:flex-row lg:items-start lg:justify-between">
      <div className="min-w-0 space-y-1">
        <p className="flex flex-wrap items-baseline gap-x-2">
          <Link to={view.href('list', { site: item.id })} className="font-medium text-primary hover:underline">{item.name ?? item.domain}</Link>
          {item.name && <span className="break-all text-xs text-muted">{item.domain}</span>}
        </p>
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-secondary">
          <StatusText tone={status.tone}>{status.text}</StatusText>
          {item.last && <span>Last reading {formatDateTime(item.last.crawled_at)}</span>}
          <span>{RELEVANCE_LABELS[item.relevance]}</span>
          <span>{SOURCE_LABELS[item.source]}</span>
          {item.new_changes > 0 && <Link to={view.href('changes', { from: item.id })} className="text-accent hover:underline">{item.new_changes} new change{item.new_changes === 1 ? '' : 's'}</Link>}
        </p>
        {item.note && <p className="break-words text-secondary">{item.note}</p>}
      </div>
      <div className="flex shrink-0 flex-wrap gap-2">
        <Button asChild size="sm" variant="outline"><Link to={view.href('list', { site: item.id })}>Details<span className="sr-only"> of {item.domain}</span></Link></Button>
        {view.canEdit && <Button size="sm" variant="ghost" onClick={() => view.onEdit(item)}>Edit<span className="sr-only"> {item.domain}</span></Button>}
        {view.canEdit && <Button size="sm" variant="ghost" onClick={onRemove}>Remove<span className="sr-only"> {item.domain}</span></Button>}
      </div>
    </li>
  );
}

function Schedule({ view }: { view: CompetitorView }) {
  const save = useSaveSchedule(view.projectId);
  const { frequency } = view.overview;
  return (
    <Section title="Check for changes" description="How often Asimply reads the listed websites again. Each reading is at most eleven pages per website, and follows robots.txt.">
      {view.canEdit ? (
        <Segmented label="Reading schedule" value={save.isPending ? save.variables ?? frequency : frequency} onChange={(next) => { if (next !== frequency) save.mutate(next); }}
          options={FREQUENCIES.map((id) => ({ id, label: FREQUENCY_LABELS[id] }))} />
      ) : <p className="text-sm text-secondary">{FREQUENCY_LABELS[frequency]}.</p>}
      {save.error && <p role="alert" className="mt-2 text-sm text-critical">{errorMessage(save.error, 'Could not save the schedule.')}</p>}
    </Section>
  );
}

/** The confirmed competitors with their reading status, the schedule and earlier analyses. */
export function ListTab({ view }: { view: CompetitorView }) {
  const { competitors, runs } = view.overview;
  const [removing, setRemoving] = useState<Competitor | null>(null);
  const remove = useRemoveCompetitor(view.projectId);
  return (
    <div className="space-y-8">
      {competitors.length === 0 ? (
        <EmptyState title="No competitors added" description="Add up to five competitor websites to compare with yours."
          actionLabel={view.canEdit ? 'Add competitor' : undefined} onAction={() => view.onAdd()} />
      ) : (
        <Section title="Your competitors" meta={<span className="text-xs tabular-nums text-muted">{competitors.length} of {MAX_COMPETITORS}</span>}
          description="Confirmed by your team. Being listed here is not a statement about their size or success.">
          <ul className="divide-y divide-line rounded-lg border border-line">
            {competitors.map((item) => <CompetitorRow key={item.id} view={view} item={item} onRemove={() => { remove.reset(); setRemoving(item); }} />)}
          </ul>
        </Section>
      )}
      <Suggestions view={view} />
      {competitors.length > 0 && <Schedule view={view} />}
      {runs.length > 0 && (
        <Section title="Previous analyses">
          <ul className="divide-y divide-line rounded-lg border border-line">
            {runs.map((run) => (
              <li key={run.id} className="flex flex-col gap-x-4 gap-y-1 px-4 py-2.5 text-sm sm:flex-row sm:items-center">
                <span className="w-44 shrink-0 text-xs text-secondary">{formatDateTime(run.created_at)}</span>
                <span className="w-32 shrink-0"><StatusText tone={RUN_TONES[run.status]}>{RUN_LABELS[run.status]}</StatusText></span>
                <span className="min-w-0 text-secondary">{runText(run)}{run.trigger === 'scheduled' ? ' Scheduled.' : ''}</span>
              </li>
            ))}
          </ul>
        </Section>
      )}
      <ConfirmDialog open={removing !== null} onOpenChange={(open) => { if (!open) setRemoving(null); }} title={`Remove ${removing?.domain ?? 'competitor'}?`}
        description={remove.error ? errorMessage(remove.error, 'The competitor could not be removed.')
          : 'Its readings and change history are deleted and the comparison is rebuilt without it. Tasks you already created stay in the Action Plan.'}
        confirmLabel="Remove" destructive loading={remove.isPending}
        onConfirm={() => removing && remove.mutate(removing.id, { onSuccess: () => setRemoving(null) })} />
    </div>
  );
}
