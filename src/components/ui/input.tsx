import * as React from 'react';
import { cn } from '@/src/lib/utils';
import { FIELD_BASE, FIELD_HEIGHT } from './field';

export interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {}

export const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ className, type, ...props }, ref) => (
    <input ref={ref} type={type} className={cn(FIELD_BASE, FIELD_HEIGHT, className)} {...props} />
  )
);
Input.displayName = 'Input';
