import type { ReactNode } from 'react';
import { cn } from '@/src/lib/utils';

export const SITE_WIDTH = 'mx-auto w-full max-w-[1120px] px-5 sm:px-8';

/** One band of a public page: a line above, a heading on the left, content below. `inverse` is the dark band. */
export function MarketingSection({ id, title, description, inverse, children }: {
  id?: string; title: string; description?: ReactNode; inverse?: boolean; children?: ReactNode;
}) {
  return (
    <section id={id} aria-label={title} className={cn('scroll-mt-14 border-t border-line', inverse && 'dark bg-surface text-primary')}>
      <div className={cn(SITE_WIDTH, 'py-16 sm:py-24')}>
        <h2 className="max-w-2xl text-3xl font-semibold tracking-tighter text-primary sm:text-4xl">{title}</h2>
        {description && <p className="mt-4 max-w-2xl text-lg text-secondary">{description}</p>}
        {children && <div className="mt-10 sm:mt-12">{children}</div>}
      </div>
    </section>
  );
}

/** Marks a picture of the product that shows no real data. */
export function ExampleLabel({ children = 'Illustrative example' }: { children?: ReactNode }) {
  return <span className="shrink-0 whitespace-nowrap text-xs text-muted">{children}</span>;
}
