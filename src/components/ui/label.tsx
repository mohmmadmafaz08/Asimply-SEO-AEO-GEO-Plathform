import * as React from 'react';
import { cn } from '@/src/lib/utils';

export const Label = React.forwardRef<
  HTMLLabelElement,
  React.LabelHTMLAttributes<HTMLLabelElement>
>(({ className, ...props }, ref) => (
  <label
    ref={ref}
    className={cn('text-[13px] font-medium leading-5 text-[var(--text-primary)]', className)}
    {...props}
  />
));
Label.displayName = 'Label';
