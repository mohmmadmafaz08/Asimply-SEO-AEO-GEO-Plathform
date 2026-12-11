import type { ReactNode } from 'react';
import { StatusText } from '@/src/components/shared/Dot';
import { OBSERVATION_LABELS, type ObservationState } from '../pageModel';

/** One of the four observation states, as text (with its meaning for screen readers and as a tooltip). */
export function ObservationBadge({ state }: { state: ObservationState }) {
  const { label, meaning } = OBSERVATION_LABELS[state];
  const text = <>{label}<span className="sr-only">: {meaning}</span></>;
  return (
    <span title={meaning} className="relative text-sm text-muted">
      {state === 'truncated' ? <StatusText tone="medium">{text}</StatusText> : text}
    </span>
  );
}

/**
 * A stored value with its observation state: the value when it was read (marked when only partly read), otherwise
 * the state instead of a value, so "not found" is never confused with "not collected".
 */
export function ObservedValue({ state, children }: { state: ObservationState; children: ReactNode }) {
  if (state === 'measured') return <>{children}</>;
  if (state === 'truncated') return <span className="inline-flex flex-wrap items-center gap-2">{children}<ObservationBadge state="truncated" /></span>;
  return <ObservationBadge state={state} />;
}
