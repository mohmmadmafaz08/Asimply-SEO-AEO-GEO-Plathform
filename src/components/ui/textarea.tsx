import * as React from 'react';
import { cn } from '@/src/lib/utils';
import { FIELD_BASE } from './field';

export interface TextareaProps extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {}

export const Textarea = React.forwardRef<HTMLTextAreaElement, TextareaProps>(
  ({ className, ...props }, ref) => (
    <textarea
      ref={ref}
      className={cn(FIELD_BASE, 'min-h-[88px] px-2.5 py-2 pointer-coarse:text-lg', className)}
      {...props}
    />
  )
);
Textarea.displayName = 'Textarea';
