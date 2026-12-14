import { useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { cn } from '@/src/lib/utils';
import { TAB_ACTIVE_CLASS, TAB_CLASS, TAB_LIST_CLASS } from '@/src/components/ui/tabs';

/** count: an optional number shown after the label (for example open alerts), announced with countLabel. */
export type SectionTab = { id: string; label: string; href: string; count?: number; countLabel?: string };

/** Links between the parts of one page (Website Audit, SEO Intelligence, Settings). Each part has its own URL. */
export function SectionTabs({ label, tabs, activeId, className }: { label: string; tabs: SectionTab[]; activeId: string; className?: string }) {
  const nav = useRef<HTMLElement>(null);
  // The strip scrolls sideways on small screens: keep the current tab in view (the strip only, never the page).
  useEffect(() => {
    const strip = nav.current;
    const current = strip?.querySelector<HTMLElement>('[aria-current="page"]');
    if (strip && current) strip.scrollLeft = Math.max(0, current.offsetLeft - (strip.clientWidth - current.offsetWidth) / 2);
  }, [activeId]);

  return (
    <nav ref={nav} aria-label={label} className={cn('relative', TAB_LIST_CLASS, className)}>
      {tabs.map((tab) => (
        <Link key={tab.id} to={tab.href} aria-current={tab.id === activeId ? 'page' : undefined}
          className={cn(TAB_CLASS, tab.id === activeId && TAB_ACTIVE_CLASS)}>
          {tab.label}
          {tab.count !== undefined && tab.count > 0 && (
            <span className="ml-1.5 inline-flex min-w-5 items-center justify-center rounded-full bg-accent-soft px-1.5 text-2xs font-semibold tabular-nums text-accent">
              {tab.count}<span className="sr-only"> {tab.countLabel ?? ''}</span>
            </span>
          )}
        </Link>
      ))}
    </nav>
  );
}
