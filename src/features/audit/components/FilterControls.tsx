import { type ReactNode, useEffect, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import { Input } from '@/src/components/ui/input';
import { cn } from '@/src/lib/utils';

// Controls shared by the Pages and Links filter bars.

export function toggle<T>(list: T[], value: T): T[] {
  return list.includes(value) ? list.filter((item) => item !== value) : [...list, value];
}

export function Chip({ pressed, onClick, children }: { pressed: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" aria-pressed={pressed} onClick={onClick}
      className={cn('inline-flex items-center gap-1.5 rounded-[6px] border px-2 py-1 text-[12px] font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--accent)]',
        pressed ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]' : 'border-[var(--border)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]')}>
      {children}
    </button>
  );
}

export const Count = ({ value }: { value: number }) => <span className="tabular-nums font-normal opacity-80">{value.toLocaleString('en')}</span>;

export function Group({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={label}>
      <span className="mr-1 w-full text-[12px] text-[var(--text-secondary)] sm:w-auto">{label}</span>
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
      <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-secondary)]" aria-hidden="true" />
      <Input ref={input} type="search" value={text} maxLength={200} placeholder={placeholder} aria-label={label} className="h-8 pl-8 text-[13px]"
        onChange={(event) => { const typed = event.target.value; setText(typed); onQuery(typed); }} />
    </div>
  );
}

export const SELECT = 'h-8 rounded-[7px] border border-[var(--border)] bg-[var(--bg)] px-2 text-[13px] text-[var(--text-primary)]';
