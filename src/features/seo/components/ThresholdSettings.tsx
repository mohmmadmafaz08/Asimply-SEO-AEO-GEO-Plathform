import { type FormEvent, useState } from 'react';
import { SlidersHorizontal } from 'lucide-react';
import { Button } from '@/src/components/ui/button';
import { Input } from '@/src/components/ui/input';
import { errorMessage } from '@/src/features/audit/useAudit';
import { useSaveSeoSettings } from '../useSeo';
import type { SeoView } from '../view';

// Labels and input hints only: the search-console function and the database validate the same keys and bounds again.
export const THRESHOLD_FIELDS = [
  { key: 'min_query_impressions', label: 'Minimum impressions for query rules', hint: 'Low CTR, metadata alignment, intent and content gaps', min: 10, max: 100_000, step: 1 },
  { key: 'striking_min_impressions', label: 'Minimum impressions near the first page', hint: 'Striking distance and internal linking', min: 10, max: 100_000, step: 1 },
  { key: 'striking_max_position', label: 'Striking distance: worst average position', hint: 'Positions after 10 up to this value', min: 11, max: 50, step: 0.5 },
  { key: 'emerging_min_impressions', label: 'Minimum impressions for a new query', hint: 'Emerging queries', min: 10, max: 100_000, step: 1 },
  { key: 'change_min_clicks', label: 'Minimum previous clicks for a decline', hint: 'Declining queries and pages', min: 5, max: 100_000, step: 1 },
  { key: 'change_drop_ratio', label: 'Decline: at most this share of previous clicks', hint: 'For example 0.6 = a drop of 40% or more', min: 0.1, max: 0.9, step: 0.05 },
] as const;

type Values = Record<string, string>;

function initialValues(view: SeoView): Values {
  const used = view.status.insights?.thresholds ?? {};
  const saved = view.status.settings?.thresholds ?? {};
  return Object.fromEntries(THRESHOLD_FIELDS.map((field) => [field.key, String(saved[field.key] ?? used[field.key] ?? '')]));
}

/** Changes from the values used in the last generation; empty fields keep the engine default. */
export function thresholdOverrides(values: Values): { overrides: Record<string, number>; invalid: string[] } {
  const overrides: Record<string, number> = {};
  const invalid: string[] = [];
  for (const field of THRESHOLD_FIELDS) {
    const text = (values[field.key] ?? '').trim();
    if (!text) continue;
    const value = Number(text);
    const whole = field.step === 1;
    if (!Number.isFinite(value) || value < field.min || value > field.max || (whole && !Number.isInteger(value))) invalid.push(field.label);
    else overrides[field.key] = value;
  }
  return { overrides, invalid };
}

/** The evidence thresholds of the rules: shown to everyone, editable by owners, admins and editors. */
export function ThresholdSettings({ view }: { view: SeoView }) {
  const [open, setOpen] = useState(false);
  const [values, setValues] = useState<Values>(() => initialValues(view));
  const [problem, setProblem] = useState<string | null>(null);
  const save = useSaveSeoSettings(view.projectId);
  const used = view.status.insights?.thresholds ?? {};
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const { overrides, invalid } = thresholdOverrides(values);
    setProblem(invalid.length ? `Check: ${invalid.join('; ')}.` : null);
    if (!invalid.length) save.mutate(overrides);
  };
  return (
    <div>
      <button type="button" aria-expanded={open} onClick={() => { setOpen(!open); setValues(initialValues(view)); }}
        className="inline-flex items-center gap-1.5 rounded-sm text-xs font-medium text-secondary hover:text-primary">
        <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />Rules and evidence thresholds
      </button>
      {open && (
        <form className="mt-3 space-y-4 rounded-lg bg-subtle p-4" onSubmit={submit}>
          <p className="text-sm text-secondary">
            Minimum evidence before a rule raises an item. Higher values mean fewer, better-supported items. Changes apply when insights are refreshed.
          </p>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {THRESHOLD_FIELDS.map((field) => (
              <label key={field.key} className="space-y-1 text-xs">
                <span className="block font-medium text-primary">{field.label}</span>
                <Input type="number" inputMode="decimal" min={field.min} max={field.max} step={field.step} value={values[field.key] ?? ''}
                  disabled={!view.canEdit} onChange={(event) => setValues({ ...values, [field.key]: event.target.value })} />
                <span className="block text-muted">
                  {field.hint} · {field.min}–{field.max}{used[field.key] !== undefined && ` · last generation used ${used[field.key]}`}
                </span>
              </label>
            ))}
          </div>
          {view.canEdit ? (
            <div className="flex flex-wrap items-center gap-2">
              <Button type="submit" loading={save.isPending}>{save.isPending ? 'Saving…' : 'Save thresholds'}</Button>
              <Button type="button" variant="outline" disabled={save.isPending}
                onClick={() => { setProblem(null); save.mutate({}); setValues(Object.fromEntries(THRESHOLD_FIELDS.map((field) => [field.key, '']))); }}>
                Use engine defaults
              </Button>
              {save.isSuccess && <span role="status" className="text-xs text-secondary">Saved. Refresh insights to apply them.</span>}
            </div>
          ) : <p className="text-xs text-secondary">An owner, admin or editor can change the thresholds.</p>}
          {(problem || save.error) && <p role="alert" className="text-xs text-critical">{problem ?? errorMessage(save.error, 'Could not save the thresholds.')}</p>}
        </form>
      )}
    </div>
  );
}
