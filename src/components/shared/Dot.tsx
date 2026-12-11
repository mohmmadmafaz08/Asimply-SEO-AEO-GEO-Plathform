import { cn } from '@/src/lib/utils';

export type Tone = 'neutral' | 'accent' | 'critical' | 'high' | 'medium' | 'low' | 'success';

const TONE: Record<Tone, string> = {
  neutral: 'bg-neutral',
  accent: 'bg-accent',
  critical: 'bg-critical',
  high: 'bg-high',
  medium: 'bg-medium',
  low: 'bg-low',
  success: 'bg-success',
};

/** The only coloured part of a status: the words beside it always say the same thing. */
export function Dot({ tone = 'neutral', className }: { tone?: Tone; className?: string }) {
  return <span aria-hidden="true" className={cn('inline-block h-2 w-2 shrink-0 rounded-full', TONE[tone], className)} />;
}

/** Status text with its dot. The default way to show severity, priority and progress in lists and tables. */
export function StatusText({ tone, children, className }: { tone: Tone; children: React.ReactNode; className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-1.5 whitespace-nowrap text-xs font-medium text-primary', className)}>
      <Dot tone={tone} />
      {children}
    </span>
  );
}
