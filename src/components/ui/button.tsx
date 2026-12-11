import * as React from 'react';
import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';
import { Loader2 } from 'lucide-react';
import { cn } from '@/src/lib/utils';

// One filled (default) button per region; everything beside it is outline or ghost. Heights: 28, 32 and 36 px,
// taller on touch screens.
const buttonVariants = cva(
  'inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-md font-medium transition-[color,background-color,border-color,scale] active:scale-[0.98] disabled:pointer-events-none disabled:opacity-50 aria-busy:pointer-events-none [&_svg]:shrink-0',
  {
    variants: {
      variant: {
        default: 'bg-accent text-on-accent hover:bg-accent-hover',
        secondary: 'bg-track text-primary hover:bg-selected',
        outline: 'border border-strong bg-surface text-primary hover:bg-hover',
        ghost: 'text-secondary hover:bg-hover hover:text-primary',
        destructive: 'bg-critical text-white hover:bg-critical-hover',
        link: 'h-auto p-0 text-accent underline-offset-4 hover:underline active:scale-100',
      },
      size: {
        default: 'h-8 px-3 text-sm pointer-coarse:h-10',
        sm: 'h-7 px-2.5 text-xs pointer-coarse:h-9',
        lg: 'h-9 px-4 text-sm pointer-coarse:h-11',
        icon: 'h-8 w-8 p-0 pointer-coarse:h-9 pointer-coarse:w-9',
      },
    },
    compoundVariants: [{ variant: 'link', className: 'h-auto px-0 pointer-coarse:h-auto' }],
    defaultVariants: { variant: 'default', size: 'default' },
  }
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
  /** Shows a spinner and blocks another press. The label stays, so the width does not jump. Not with asChild. */
  loading?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, loading = false, disabled, children, ...props }, ref) => {
    const classes = cn(buttonVariants({ variant, size, className }));
    if (asChild) return <Slot ref={ref} className={classes} {...props}>{children}</Slot>;
    return (
      <button ref={ref} className={classes} disabled={disabled || loading} aria-busy={loading || undefined} {...props}>
        {loading && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
        {children}
      </button>
    );
  }
);
Button.displayName = 'Button';
