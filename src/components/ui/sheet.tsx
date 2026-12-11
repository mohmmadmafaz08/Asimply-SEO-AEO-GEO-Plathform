import * as React from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import { cn } from '@/src/lib/utils';
import { CLOSE_BUTTON_CLASS, OVERLAY_CLASS } from './dialog';

export const Sheet = DialogPrimitive.Root;
export const SheetTrigger = DialogPrimitive.Trigger;
export const SheetClose = DialogPrimitive.Close;

interface SheetContentProps extends React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content> {
  side?: 'right' | 'left';
}

export function SheetContent({
  side = 'right',
  className,
  children,
  ...props
}: SheetContentProps) {
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className={OVERLAY_CLASS} />
      <DialogPrimitive.Content
        className={cn(
          'fixed top-0 z-50 flex h-dvh w-full flex-col border-line bg-body shadow-lg outline-none',
          side === 'right'
            ? 'right-0 max-w-xl data-[state=open]:animate-slide-in-right data-[state=closed]:animate-slide-out-right sm:border-l'
            : 'left-0 max-w-[280px] border-r data-[state=open]:animate-slide-in-left data-[state=closed]:animate-slide-out-left',
          className
        )}
        {...props}
      >
        {children}
        <DialogPrimitive.Close aria-label="Close panel" className={cn(CLOSE_BUTTON_CLASS, 'absolute right-3 top-3')}>
          <X className="h-4 w-4" />
        </DialogPrimitive.Close>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}

export function SheetHeader({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('shrink-0 border-b border-line px-4 py-3.5 pr-14 sm:px-6', className)} {...props} />;
}

export function SheetTitle({
  className,
  ...props
}: React.ComponentPropsWithoutRef<typeof DialogPrimitive.Title>) {
  return (
    <DialogPrimitive.Title className={cn('text-lg font-semibold tracking-tight text-primary', className)} {...props} />
  );
}

export function SheetBody({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('flex-1 overflow-y-auto px-4 py-5 sm:px-6', className)} {...props} />;
}
