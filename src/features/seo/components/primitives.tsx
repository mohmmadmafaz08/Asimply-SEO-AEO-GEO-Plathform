import type { ReactNode } from 'react';
import { ArrowDownRight, ArrowUpRight, Info, Minus } from 'lucide-react';
import type { Intent, IntentSignal, Priority, SeoCoverage } from '@/src/lib/api/seoSchemas';
import { StatusText } from '@/src/components/shared/Dot';
import { Metric } from '@/src/components/shared/Metrics';
import { cn } from '@/src/lib/utils';
import { type Delta, INTENT_LABELS, PRIORITY_LABELS, SIGNAL_LABELS } from '../format';

/** A change between periods as text with an arrow; the words, not the colour, carry the meaning. */
export function DeltaText({ value, className }: { value: Delta; className?: string }) {
  if (value.direction === 'none') return <span className={cn('text-xs text-muted', className)} title={value.label}>—</span>;
  const Icon = value.direction === 'same' ? Minus : value.direction === 'better' ? ArrowUpRight : ArrowDownRight;
  return (
    <span className={cn('relative inline-flex items-center gap-0.5 whitespace-nowrap text-xs tabular-nums',
      value.direction === 'better' ? 'text-success' : value.direction === 'worse' ? 'text-critical' : 'text-secondary',
      className)}>
      <Icon className="h-3 w-3" aria-hidden="true" />
      {value.text}
      <span className="sr-only">: {value.label}</span>
    </span>
  );
}

export function MetricTile({ label, value, delta, detail, hint }: { label: string; value: string; delta?: Delta; detail?: string; hint?: string }) {
  return <Metric label={label} value={value} hint={hint} detail={detail} delta={delta && <DeltaText value={delta} />} />;
}

/** Explains partial data: days not collected yet, or days where Google's row limit cut the rows. */
export function CoverageNote({ coverage, label = 'Search Console data' }: { coverage: SeoCoverage | null | undefined; label?: string }) {
  if (!coverage) return null;
  const missing = coverage.days_in_range - coverage.days_fetched;
  if (missing <= 0 && coverage.days_truncated === 0) return null;
  return (
    <p className="flex items-start gap-1.5 text-xs text-muted">
      <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>
        {missing > 0 && `${label} covers ${coverage.days_fetched} of ${coverage.days_in_range} days in this range; the rest has not been collected. `}
        {coverage.days_truncated > 0 && `On ${coverage.days_truncated} day(s) Google's row limit was reached, so low-volume rows may be missing.`}
      </span>
    </p>
  );
}

export function IntentBadge({ intent, signals }: { intent: Intent | null; signals?: IntentSignal[] | null }) {
  if (!intent) return null;
  const why = signals?.length ? signals.slice(0, 4).map((signal) => `${SIGNAL_LABELS[signal.kind] ?? signal.kind}: ${signal.value}`).join('; ')
    : 'No wording signal matched.';
  return (
    <span title={`Inferred by rules (not provider data). ${why}`} className="whitespace-nowrap text-xs text-muted">
      {INTENT_LABELS[intent]}
      <span className="sr-only">. Inferred by rules. {why}</span>
    </span>
  );
}

export function PriorityPill({ priority }: { priority: Priority }) {
  return <StatusText tone={priority}>{PRIORITY_LABELS[priority]}</StatusText>;
}

/** Names the source of measured data beside a title. Plain text: the source is a fact, not a status. */
export function MeasuredLabel({ children = 'Measured · Google Search Console' }: { children?: ReactNode }) {
  return <span className="text-xs text-muted">{children}</span>;
}

/** An on/off filter. Pressed is the accent tint plus aria-pressed. */
export function ToggleChip({ pressed, onClick, children }: { pressed: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" aria-pressed={pressed} onClick={onClick}
      className={cn('inline-flex h-7 items-center gap-1 whitespace-nowrap rounded-md border px-2.5 text-xs font-medium transition-colors pointer-coarse:h-9',
        pressed ? 'border-transparent bg-accent-soft text-accent' : 'border-line text-secondary hover:bg-hover hover:text-primary')}>
      {children}
    </button>
  );
}

/** One choice out of a few (a metric, a dimension), as joined buttons with aria-pressed. */
export function Segmented<T extends string>({ label, options, value, onChange }: {
  label: string; options: readonly { id: T; label: ReactNode }[]; value: T; onChange: (value: T) => void;
}) {
  return (
    <div role="group" aria-label={label} className="inline-flex max-w-full flex-wrap gap-0.5 rounded-md bg-track p-0.5">
      {options.map((option) => (
        <button key={option.id} type="button" aria-pressed={option.id === value} onClick={() => onChange(option.id)}
          className={cn('inline-flex h-6 items-center gap-1 whitespace-nowrap rounded-sm px-2.5 text-xs font-medium transition-colors pointer-coarse:h-8',
            option.id === value ? 'bg-raised text-primary shadow-sm' : 'text-secondary hover:text-primary')}>
          {option.label}
        </button>
      ))}
    </div>
  );
}
