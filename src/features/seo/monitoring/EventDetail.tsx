import { StatusText } from '@/src/components/shared/Dot';
import { errorMessage } from '@/src/features/audit/useAudit';
import { DetailSection } from '@/src/features/audit/components/primitives';
import { InlineError, InlineLoading } from '@/src/features/audit/components/states';
import { CompetitorContext } from '@/src/features/competitors/CompetitorContext';
import { EventExplanation } from '@/src/features/ai/EventExplanation';
import type { SeoView } from '../view';
import { DetailSheet } from '../details/shared';
import { MeasuredLabel, PriorityPill } from '../components/primitives';
import { eventTitle, scopeText, STATUS_LABELS, STATUS_TONES } from './format';
import { EventActions } from './event/EventActions';
import { EventEvidence } from './event/EventEvidence';
import { EventFigures } from './event/EventFigures';
import { useEvent } from './useMonitoring';

/** One alert (?event=<id>, over any SEO tab): the change, the measured evidence, what to investigate, and its tracking. */
export function EventDetail({ view }: { view: SeoView }) {
  const eventId = view.search.event;
  const result = useEvent(view.projectId, eventId);
  const detail = result.data ?? null;
  const event = detail?.event ?? null;
  return (
    <DetailSheet open={eventId !== null} onClose={() => view.update({ event: null })}
      title={event ? eventTitle(event) : result.isPending ? 'Alert' : 'Alert not found'}
      subtitle={event && (
        <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-1">
          <PriorityPill priority={event.severity} />
          <StatusText tone={STATUS_TONES[event.status]}>{STATUS_LABELS[event.status]}</StatusText>
          <span>{scopeText(event.scope, event.monitored)}{event.condition === 'cleared' ? ' · no longer detected' : ' · still detected'}</span>
          <MeasuredLabel />
        </span>
      )}>
      {result.isPending ? <InlineLoading label="Loading alert" />
        : result.isError ? <InlineError message={errorMessage(result.error, 'Could not load the alert.')} onRetry={() => void result.refetch()} />
        : !detail || !event ? <p className="text-sm text-secondary">This alert does not exist in this project.</p>
        : (
          <>
            <EventFigures event={event} />
            <EventEvidence view={view} event={event} />
            <DetailSection title="Needs investigation">
              <p className="text-sm text-secondary">
                The evidence shows what changed and where, not why. Asimply does not attribute a change to an algorithm update, a competitor,
                content or a website change: these steps help a person find out.
              </p>
              {event.evidence.steps.length > 0 && (
                <ol className="list-decimal space-y-1 pl-5 text-sm text-primary">{event.evidence.steps.map((step) => <li key={step}>{step}</li>)}</ol>
              )}
            </DetailSection>
            <CompetitorContext projectId={view.projectId} start={event.baseline_start} end={event.current_end} />
            <EventExplanation projectId={view.projectId} eventId={event.id} />
            <EventActions projectId={view.projectId} detail={detail} canEdit={view.canEdit} />
          </>
        )}
    </DetailSheet>
  );
}
