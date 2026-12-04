import type { ReactNode } from 'react';
import { cn } from '@/src/lib/utils';
import { OBSERVATION_LABELS, type ObservationState } from '../pageModel';

const TONE: Record<ObservationState, string> = {
  measured: 'border-[var(--border)] text-[var(--text-secondary)]',
  truncated: 'border-[var(--medium)]/50 bg-[var(--medium-soft)] text-[var(--text-primary)]',
  unavailable: 'border-[var(--border)] bg-[var(--surface-subtle)] text-[var(--text-primary)]',
  not_checked: 'border-dashed border-[var(--border)] text-[var(--text-secondary)]',
};

/** One of the four observation states, as text (with its meaning for screen readers and as a tooltip). */
export function ObservationBadge({ state }: { state: ObservationState }) {
  const { label, meaning } = OBSERVATION_LABELS[state];
  return (
    <span title={meaning} className={cn('inline-flex shrink-0 items-center rounded-[4px] border px-1.5 py-0.5 text-[11px] font-medium', TONE[state])}>
      {label}<span className="sr-only">: {meaning}</span>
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
