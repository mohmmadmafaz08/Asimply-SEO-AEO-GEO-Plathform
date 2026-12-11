import type { ReactNode } from 'react';
import { cn } from '@/src/lib/utils';

const TONES = {
  neutral: 'border-line bg-subtle',
  info: 'border-transparent bg-info-soft',
  warning: 'border-transparent bg-medium-soft',
  critical: 'border-transparent bg-critical-soft',
  success: 'border-transparent bg-success-soft',
} as const;

/** One inline message about the content below it, with at most one action. Not for decoration. */
export function Notice({ tone = 'neutral', title, children, action, role, className }: {
  tone?: keyof typeof TONES;
  title?: ReactNode;
  children?: ReactNode;
  action?: ReactNode;
  role?: 'alert' | 'status' | 'note';
  className?: string;
}) {
  return (
    <div role={role} className={cn('flex flex-col gap-3 rounded-lg border px-4 py-3 text-sm sm:flex-row sm:items-center sm:justify-between', TONES[tone], className)}>
      <div className="min-w-0 text-secondary">
        {title && <p className="font-medium text-primary">{title}</p>}
        {children}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}
