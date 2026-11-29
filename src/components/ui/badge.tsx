import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/src/lib/utils';

const badgeVariants = cva(
  'inline-flex items-center gap-1 whitespace-nowrap shrink-0 rounded-[4px] border px-1.5 py-0.5 text-[11px] font-medium leading-4',
  {
    variants: {
      variant: {
        neutral: 'border-[var(--border)] bg-[var(--surface-subtle)] text-[var(--text-secondary)]',
        accent: 'border-[var(--accent)]/30 bg-[var(--accent-soft)] text-[var(--accent)]',
        critical: 'border-[var(--critical)]/30 bg-[var(--critical-soft)] text-[var(--critical)]',
        high: 'border-[var(--high)]/30 bg-[var(--high-soft)] text-[var(--high)]',
        medium: 'border-[var(--medium)]/30 bg-[var(--medium-soft)] text-[var(--medium)]',
        low: 'border-[var(--low)]/30 bg-[var(--low-soft)] text-[var(--low)]',
        success: 'border-[var(--success)]/30 bg-[var(--success-soft)] text-[var(--success)]',
      },
    },
    defaultVariants: {
      variant: 'neutral',
    },
  }
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

export function Badge({ className, variant, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />;
}
