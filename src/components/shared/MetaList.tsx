import type { ReactNode } from 'react';
import { cn } from '@/src/lib/utils';

export type MetaItem = { label: string; value: ReactNode; mono?: boolean };

/** A wrapping row of "label value" facts. Used under page titles and above results. */
export function MetaList({ items, label, className }: { items: MetaItem[]; label?: string; className?: string }) {
  return (
    <dl aria-label={label} className={cn('flex flex-wrap gap-x-5 gap-y-1 text-xs', className)}>
      {items.map((item) => (
        <div key={item.label} className="flex min-w-0 items-baseline gap-1.5">
          <dt className="shrink-0 text-muted">{item.label}</dt>
          <dd className={cn('min-w-0 break-words font-medium text-primary', item.mono && 'font-mono font-normal')}>{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}
