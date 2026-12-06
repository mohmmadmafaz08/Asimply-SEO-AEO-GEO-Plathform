import type { ReactNode } from 'react';
import { ArrowDownRight, ArrowUpRight, Info, Minus } from 'lucide-react';
import type { Intent, IntentSignal, Priority, SeoCoverage } from '@/src/lib/api/seoSchemas';
import { cn } from '@/src/lib/utils';
import { type Delta, INTENT_LABELS, PRIORITY_LABELS, SIGNAL_LABELS } from '../format';

/** A change between periods as text with an arrow; the words, not the colour, carry the meaning. */
export function DeltaText({ value, className }: { value: Delta; className?: string }) {
  if (value.direction === 'none') return <span className={cn('text-[12px] text-[var(--text-muted)]', className)} title={value.label}>—</span>;
  const Icon = value.direction === 'same' ? Minus : value.direction === 'better' ? ArrowUpRight : ArrowDownRight;
  return (
    <span className={cn('relative inline-flex items-center gap-0.5 whitespace-nowrap text-[12px] tabular-nums',
      value.direction === 'better' ? 'text-[var(--success)]' : value.direction === 'worse' ? 'text-[var(--critical)]' : 'text-[var(--text-secondary)]',
      className)}>
      <Icon className="h-3 w-3" aria-hidden="true" />
      {value.text}
      <span className="sr-only">: {value.label}</span>
    </span>
  );
}

export function MetricTile({ label, value, delta, detail, hint }: { label: string; value: string; delta?: Delta; detail?: string; hint?: string }) {
  return (
    <div className="flex min-w-0 flex-col rounded-[8px] border border-[var(--border)] bg-[var(--bg)] px-3.5 py-3">
      <dt className="flex items-center gap-1 text-[12px] text-[var(--text-secondary)]">
        {label}
        {hint && <span title={hint} className="text-[var(--text-muted)]"><Info className="h-3 w-3" aria-hidden="true" /><span className="sr-only">{hint}</span></span>}
      </dt>
      <dd className="mt-1 text-[22px] font-semibold tabular-nums leading-7 text-[var(--text-primary)]">{value}</dd>
      {delta && <dd className="mt-0.5"><DeltaText value={delta} /></dd>}
      {detail && <dd className="mt-0.5 text-[12px] leading-4 text-[var(--text-secondary)]">{detail}</dd>}
    </div>
  );
}

/** Explains partial data: days not collected yet, or days where Google's row limit cut the rows. */
export function CoverageNote({ coverage, label = 'Search Console data' }: { coverage: SeoCoverage | null | undefined; label?: string }) {
  if (!coverage) return null;
  const missing = coverage.days_in_range - coverage.days_fetched;
  if (missing <= 0 && coverage.days_truncated === 0) return null;
  return (
    <p className="flex items-start gap-1.5 text-[12px] leading-4 text-[var(--text-secondary)]">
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
    <span title={`Inferred by rules (not provider data). ${why}`}
      className="inline-flex items-center rounded-[4px] border border-[var(--border)] px-1.5 py-0.5 text-[11px] text-[var(--text-secondary)]">
      {INTENT_LABELS[intent]}
      <span className="sr-only">. Inferred by rules. {why}</span>
    </span>
  );
}

const PRIORITY_SWATCH: Record<Priority, string> = { high: 'bg-[var(--high)]', medium: 'bg-[var(--medium)]', low: 'bg-[var(--low)]' };

export function PriorityPill({ priority }: { priority: Priority }) {
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5 rounded-[4px] border border-[var(--border)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--text-primary)]">
      <span aria-hidden="true" className={cn('h-2 w-2 rounded-full', PRIORITY_SWATCH[priority])} />
      {PRIORITY_LABELS[priority]}
    </span>
  );
}

export function MeasuredLabel({ children = 'Measured · Google Search Console' }: { children?: ReactNode }) {
  return (
    <span className="inline-flex items-center rounded-[4px] bg-[var(--accent-soft)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--accent)]">
      {children}
    </span>
  );
}

export function ToggleChip({ pressed, onClick, children }: { pressed: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" aria-pressed={pressed} onClick={onClick}
      className={cn('rounded-[6px] border px-2.5 py-1 text-[12px] font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--accent)]',
        pressed ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--text-primary)]'
          : 'border-[var(--border)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]')}>
      {children}
    </button>
  );
}
