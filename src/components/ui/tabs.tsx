import * as React from 'react';
import * as TabsPrimitive from '@radix-ui/react-tabs';
import { cn } from '@/src/lib/utils';

/** Underlined navigation. Links that act as tabs (audit, SEO and settings sections) use the same classes. */
export const TAB_LIST_CLASS = 'flex w-full items-center gap-5 overflow-x-auto border-b border-line [scrollbar-width:none]';
export const TAB_CLASS =
  '-mb-px inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap border-b-2 border-transparent text-sm font-medium text-secondary transition-colors hover:text-primary -outline-offset-2 pointer-coarse:h-11';
export const TAB_ACTIVE_CLASS = 'border-accent text-primary';

export const Tabs = TabsPrimitive.Root;

export function TabsList({ className, ...props }: React.ComponentPropsWithoutRef<typeof TabsPrimitive.List>) {
  return <TabsPrimitive.List className={cn(TAB_LIST_CLASS, className)} {...props} />;
}

export function TabsTrigger({ className, ...props }: React.ComponentPropsWithoutRef<typeof TabsPrimitive.Trigger>) {
  return (
    <TabsPrimitive.Trigger
      className={cn(TAB_CLASS, 'data-[state=active]:border-accent data-[state=active]:text-primary', className)}
      {...props}
    />
  );
}

export function TabsContent({ className, ...props }: React.ComponentPropsWithoutRef<typeof TabsPrimitive.Content>) {
  return <TabsPrimitive.Content className={cn('pt-5 focus:outline-none', className)} {...props} />;
}
