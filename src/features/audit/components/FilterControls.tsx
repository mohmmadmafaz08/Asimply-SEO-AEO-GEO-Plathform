import { type ReactNode, useEffect, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import { Input } from '@/src/components/ui/input';
import { cn } from '@/src/lib/utils';

// Controls shared by the Pages, Links and comparison filter bars.

export function toggle<T>(list: T[], value: T): T[] {
  return list.includes(value) ? list.filter((item) => item !== value) : [...list, value];
}

export function Chip({ pressed, onClick, children }: { pressed: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" aria-pressed={pressed} onClick={onClick}
      className={cn('inline-flex h-7 items-center gap-1.5 whitespace-nowrap rounded-md border px-2.5 text-xs font-medium transition-colors pointer-coarse:h-9',
        pressed ? 'border-transparent bg-accent-soft text-accent' : 'border-line text-secondary hover:bg-hover hover:text-primary')}>
      {children}
    </button>
  );
}

export const Count = ({ value }: { value: number }) => <span className="tabular-nums font-normal">{value.toLocaleString('en')}</span>;

export function Group({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={label}>
      <span className="mr-1 w-full text-xs text-muted sm:w-auto">{label}</span>
      {children}
    </div>
  );
}

type SearchProps = { query: string; label: string; placeholder: string; onQuery: (typed: string) => void };

/** Keeps what was typed while the URL catches up (as the issue search box does). */
export function SearchBox({ query, label, placeholder, onQuery }: SearchProps) {
  const [text, setText] = useState(query);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { if (document.activeElement !== input.current) setText(query); }, [query]);
  return (
    <div className="relative w-full min-w-0 sm:w-auto sm:flex-1">
      <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" aria-hidden="true" />
      <Input ref={input} type="search" value={text} maxLength={200} placeholder={placeholder} aria-label={label} className="pl-8"
        onChange={(event) => { const typed = event.target.value; setText(typed); onQuery(typed); }} />
    </div>
  );
}
