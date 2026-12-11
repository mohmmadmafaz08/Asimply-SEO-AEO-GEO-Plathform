import { Dot } from '@/src/components/shared/Dot';
import { cn } from '@/src/lib/utils';
import { linkExplanation, linkOutcome } from '../linkOutcomes';

/**
 * A link-check outcome as text. Only a confirmed broken link carries the red dot; every other outcome is plain text,
 * so restricted, rate-limited or unreachable targets never look broken. Pass requests so the explanation never says
 * "not requested" for a target that was requested.
 */
export function LinkOutcomeBadge({ outcome, requests = 0, describe = false }: { outcome: string | null; requests?: number; describe?: boolean }) {
  const copy = linkOutcome(outcome);
  const explanation = linkExplanation(outcome, requests);
  const broken = copy.group === 'confirmed_broken';
  return (
    <span title={explanation} className={cn('inline-flex items-center gap-1.5 text-xs', broken ? 'font-medium text-primary' : 'text-secondary')}>
      {broken && <Dot tone="critical" />}
      {copy.label}{describe && <span className="sr-only">: {explanation}</span>}
    </span>
  );
}
