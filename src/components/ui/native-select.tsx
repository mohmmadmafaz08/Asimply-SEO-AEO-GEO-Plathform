import * as React from 'react';
import { ChevronDown } from 'lucide-react';
import { cn } from '@/src/lib/utils';
import { FIELD_BASE, FIELD_HEIGHT } from './field';

/** A native select with the field look, for short fixed lists where the platform picker is enough. */
export const NativeSelect = React.forwardRef<HTMLSelectElement, React.SelectHTMLAttributes<HTMLSelectElement>>(
  ({ className, children, ...props }, ref) => (
    <span className={cn('relative inline-flex', className)}>
      <select ref={ref} className={cn(FIELD_BASE, FIELD_HEIGHT, 'appearance-none pr-8')} {...props}>{children}</select>
      <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" aria-hidden="true" />
    </span>
  )
);
NativeSelect.displayName = 'NativeSelect';
