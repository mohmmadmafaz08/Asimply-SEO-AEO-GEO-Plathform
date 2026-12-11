import type { ReactNode } from 'react';
import { cn } from '@/src/lib/utils';

/**
 * A titled part of a page: heading, optional source label and action, then content directly on the page. Spacing groups
 * it, so it needs no border; only the object inside (a table, a chart) may have one.
 */
export function Section({ title, label, meta, description, actions, className, children }: {
  title: string;
  /** Accessible name when it must differ from the visible title. */
  label?: string;
  /** Short facts beside the title: source, counts, AI label. */
  meta?: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section aria-label={label ?? title} className={cn('min-w-0', className)}>
      <div className="mb-3 flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <div className="flex min-h-7 flex-wrap items-center gap-x-2.5 gap-y-1">
            <h2 className="text-base font-semibold tracking-tight text-primary">{title}</h2>
            {meta}
          </div>
          {description && <p className="max-w-3xl text-sm text-secondary">{description}</p>}
        </div>
        {actions && <div className="flex min-h-7 shrink-0 flex-wrap items-center gap-2">{actions}</div>}
      </div>
      {children}
    </section>
  );
}
