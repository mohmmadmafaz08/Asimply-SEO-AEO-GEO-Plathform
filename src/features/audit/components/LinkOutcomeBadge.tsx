import { cn } from '@/src/lib/utils';
import { linkExplanation, linkOutcome } from '../linkOutcomes';

/**
 * A link-check outcome as text. Only a confirmed broken link carries the critical colour; every other outcome is
 * neutral, so restricted, rate-limited or unreachable targets never look broken. Pass requests so the explanation
 * never says "not requested" for a target that was requested.
 */
export function LinkOutcomeBadge({ outcome, requests = 0, describe = false }: { outcome: string | null; requests?: number; describe?: boolean }) {
  const copy = linkOutcome(outcome);
  const explanation = linkExplanation(outcome, requests);
  const broken = copy.group === 'confirmed_broken';
  return (
    <span title={explanation}
      className={cn('inline-flex shrink-0 items-center gap-1.5 rounded-[4px] border px-1.5 py-0.5 text-[11px] font-medium',
        broken ? 'border-[var(--critical)]/40 bg-[var(--critical-soft)] text-[var(--text-primary)]' : 'border-[var(--border)] text-[var(--text-secondary)]')}>
      {broken && <span aria-hidden="true" className="h-2 w-2 rounded-full bg-[var(--critical)]" />}
      {copy.label}{describe && <span className="sr-only">: {explanation}</span>}
    </span>
  );
}
