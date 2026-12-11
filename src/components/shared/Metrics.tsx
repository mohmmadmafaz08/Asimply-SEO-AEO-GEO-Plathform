import { type ReactNode, useId } from 'react';
import { Info } from 'lucide-react';
import { cn } from '@/src/lib/utils';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/src/components/ui/tooltip';

/** Headline numbers as one ruled strip instead of separate cards. The 1 px gaps are the rules, at any wrap. */
export function MetricStrip({ label, columns = 4, children }: { label?: string; columns?: 3 | 4; children: ReactNode }) {
  return (
    <dl aria-label={label}
      className={cn('grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-line bg-track', columns === 4 ? 'lg:grid-cols-4' : 'sm:grid-cols-3')}>
      {children}
    </dl>
  );
}

type MetricProps = {
  label: string;
  /** The number, already formatted. */
  value: ReactNode;
  /** The value was not collected. Shown in words and quieter than a number, so it can never be read as zero. */
  unavailable?: boolean;
  hint?: string;
  delta?: ReactNode;
  detail?: ReactNode;
  action?: ReactNode;
  testId?: string;
  className?: string;
};

export function Metric({ label, value, unavailable = false, hint, delta, detail, action, testId, className }: MetricProps) {
  return (
    <div className={cn('flex min-w-0 flex-col bg-surface px-4 py-3', className)}>
      <dt className="flex items-center gap-1 text-xs text-secondary">
        {label}
        {hint && <Hint text={hint} />}
      </dt>
      <dd className="mt-1 flex flex-wrap items-baseline gap-x-2">
        <span className={unavailable ? 'text-base text-muted' : 'text-xl font-semibold tabular-nums tracking-tight text-primary'} data-testid={testId}>{value}</span>
        {delta}
      </dd>
      {detail && <dd className="mt-0.5 text-xs text-muted">{detail}</dd>}
      {action && <dd className="mt-auto pt-2">{action}</dd>}
    </div>
  );
}

/** A definition behind an info icon: hover, focus and screen readers all get the text. Its name stays short. */
export function Hint({ text }: { text: string }) {
  const id = useId();
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button type="button" aria-label="Definition" aria-describedby={id} className="inline-flex rounded-sm text-muted hover:text-primary">
          <Info className="h-3 w-3" aria-hidden="true" />
        </button>
      </TooltipTrigger>
      <span id={id} hidden>{text}</span>
      <TooltipContent>{text}</TooltipContent>
    </Tooltip>
  );
}
