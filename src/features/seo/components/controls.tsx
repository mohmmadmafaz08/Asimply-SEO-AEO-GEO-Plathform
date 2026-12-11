import { type ReactNode, useEffect, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import { Input } from '@/src/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/src/components/ui/select';
import { cn } from '@/src/lib/utils';
import { ToggleChip } from './primitives';

/** Text search written to the URL after a short pause, so typing does not issue one request per key. */
export function SearchBox({ value, onChange, label, placeholder }: { value: string; onChange: (value: string) => void; label: string; placeholder: string }) {
  const [text, setText] = useState(value);
  const latest = useRef(onChange);
  latest.current = onChange;
  useEffect(() => setText(value), [value]);
  useEffect(() => {
    if (text.trim() === value) return undefined;
    const timer = window.setTimeout(() => latest.current(text.trim()), 350);
    return () => window.clearTimeout(timer);
  }, [text, value]);
  return (
    <div className="relative w-full sm:w-64">
      <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" aria-hidden="true" />
      <Input type="search" value={text} onChange={(event) => setText(event.target.value)} aria-label={label} placeholder={placeholder}
        maxLength={200} className="pl-8" />
    </div>
  );
}

export function SortSelect<T extends string>({ value, options, onChange, label = 'Sort by' }: {
  value: T; options: { id: T; label: string }[]; onChange: (value: T) => void; label?: string;
}) {
  return (
    <Select value={value} onValueChange={(next) => onChange(next as T)}>
      <SelectTrigger className="w-auto min-w-[170px]" aria-label={label}><SelectValue /></SelectTrigger>
      <SelectContent>{options.map((option) => <SelectItem key={option.id} value={option.id}>{option.label}</SelectItem>)}</SelectContent>
    </Select>
  );
}

/** A multi-select filter as a row of toggle chips; counts are shown only when the server returned them. */
export function ChipFilter<T extends string>({ label, options, selected, onChange, labels, counts }: {
  label: string; options: readonly T[]; selected: string[]; onChange: (next: string[]) => void; labels: Record<T, string>;
  counts?: Record<string, number>;
}) {
  const toggle = (option: T) => onChange(selected.includes(option) ? selected.filter((item) => item !== option) : [...selected, option]);
  return (
    <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={label}>
      <span className="mr-1 text-xs text-muted">{label}</span>
      {options.map((option) => (
        <ToggleChip key={option} pressed={selected.includes(option)} onClick={() => toggle(option)}>
          {labels[option]}{counts && <>{' '}<span className={cn('font-normal', !selected.includes(option) && 'text-muted')}>{counts[option] ?? 0}</span></>}
        </ToggleChip>
      ))}
    </div>
  );
}

export function FilterRow({ children }: { children: ReactNode }) {
  return <div className="flex flex-col gap-x-4 gap-y-2 sm:flex-row sm:flex-wrap sm:items-center">{children}</div>;
}
