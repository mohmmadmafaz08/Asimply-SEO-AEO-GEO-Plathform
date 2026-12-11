import { type ReactNode, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { cn } from '@/src/lib/utils';
import { useMediaQuery, WIDE_QUERY } from '../useMediaQuery';

type Props = { title: string; meta?: ReactNode; action?: ReactNode; children: ReactNode; className?: string };

/**
 * A section that is open on wide screens and starts collapsed on narrow ones (a native disclosure: keyboard
 * and screen readers work without extra code). The person's own toggle wins over the viewport default.
 */
export function ResponsiveSection({ title, meta, action, children, className }: Props) {
  const wide = useMediaQuery(WIDE_QUERY);
  const [chosen, setChosen] = useState<boolean | null>(null);
  const open = chosen ?? wide;
  return (
    <details open={open} onToggle={(event) => setChosen(event.currentTarget.open)}
      className={cn('group', className)}>
      <summary className="flex min-h-7 list-none items-center gap-2.5 rounded-sm max-md:min-h-11 max-md:border-b max-md:border-line [&::-webkit-details-marker]:hidden">
        <h3 className="text-base font-semibold tracking-tight text-primary">{title}</h3>
        {meta && <span className="text-xs text-muted">{meta}</span>}
        <ChevronDown aria-hidden="true" className="ml-auto h-4 w-4 shrink-0 text-muted transition-transform group-open:rotate-180" />
      </summary>
      <div className="pt-3">
        {children}
        {action && <div className="mt-3">{action}</div>}
      </div>
    </details>
  );
}
