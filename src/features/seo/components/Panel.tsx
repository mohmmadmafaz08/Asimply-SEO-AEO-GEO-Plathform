import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';

/** A titled section of an SEO tab, with an optional "view all" link and a label naming where the data comes from. */
export function Panel({ title, label, moreHref, moreLabel = 'View all', children }: {
  title: string; label?: ReactNode; moreHref?: string; moreLabel?: string; children: ReactNode;
}) {
  return (
    <section className="min-w-0 space-y-3 rounded-[10px] border border-[var(--border)] bg-[var(--bg)] p-4" aria-label={title}>
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-[14px] font-semibold text-[var(--text-primary)]">{title}</h2>
          {label}
        </div>
        {moreHref && <Link to={moreHref} className="text-[12px] font-medium text-[var(--accent)] hover:underline">{moreLabel}</Link>}
      </header>
      {children}
    </section>
  );
}
