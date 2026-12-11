import { useId } from 'react';

/** One choice out of a few, with exact counts: native radios (arrow keys move between options) in the segmented look. */
export function RadioSegments<T extends string | null>({ label, options, value, onChange }: {
  label: string; options: readonly { id: T; label: string; count?: number }[]; value: T; onChange: (value: T) => void;
}) {
  const name = useId();
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex max-w-full flex-wrap gap-0.5 rounded-md bg-track p-0.5">
      {options.map((option) => (
        <label key={option.id ?? 'all'}
          className="relative inline-flex h-7 items-center gap-1.5 rounded-sm px-2.5 text-sm font-medium text-secondary transition-colors hover:text-primary has-[:checked]:bg-raised has-[:checked]:text-primary has-[:checked]:shadow-sm has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-focus pointer-coarse:h-9">
          <input type="radio" name={name} className="sr-only" checked={value === option.id} onChange={() => onChange(option.id)} />
          {option.label}
          {option.count !== undefined && <span className="tabular-nums text-xs font-normal text-muted">{option.count.toLocaleString('en')}</span>}
        </label>
      ))}
    </div>
  );
}
