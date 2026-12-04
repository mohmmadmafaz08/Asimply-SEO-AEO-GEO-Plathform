import { type ReactNode, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { cn } from '@/src/lib/utils';
import { useMediaQuery, WIDE_QUERY } from '../useMediaQuery';

type Props = { title: string; meta?: ReactNode; action?: ReactNode; children: ReactNode; className?: string };

/**
 * A card section that is open on wide screens and starts collapsed on narrow ones (a native disclosure: keyboard
 * and screen readers work without extra code). The person's own toggle wins over the viewport default.
 */
export function ResponsiveSection({ title, meta, action, children, className }: Props) {
  const wide = useMediaQuery(WIDE_QUERY);
  const [chosen, setChosen] = useState<boolean | null>(null);
  const open = chosen ?? wide;
  return (
    <details open={open} onToggle={(event) => setChosen(event.currentTarget.open)}
      className={cn('group rounded-[10px] border border-[var(--border)] bg-[var(--surface-elevated)]', className)}>
      <summary className="flex cursor-pointer list-none items-center gap-2 rounded-[10px] px-5 py-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--accent)] [&::-webkit-details-marker]:hidden">
        <h3 className="text-[15px] font-medium leading-6 text-[var(--text-primary)]">{title}</h3>
        {meta && <span className="text-[12px] tabular-nums text-[var(--text-secondary)]">{meta}</span>}
        <ChevronDown aria-hidden="true" className="ml-auto h-4 w-4 shrink-0 text-[var(--text-secondary)] transition-transform group-open:rotate-180 motion-reduce:transition-none" />
      </summary>
      <div className="px-5 pb-5">
        {children}
        {action && <div className="mt-3">{action}</div>}
      </div>
    </details>
  );
}
