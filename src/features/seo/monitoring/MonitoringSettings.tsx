import { type FormEvent, useState } from 'react';
import { Button } from '@/src/components/ui/button';
import { Input } from '@/src/components/ui/input';
import { NativeSelect } from '@/src/components/ui/native-select';
import { Switch } from '@/src/components/ui/switch';
import { FREQUENCIES, type Frequency, type MonitoringStatus } from '@/src/lib/api/monitoringSchemas';
import { errorMessage } from '@/src/features/audit/useAudit';
import { FREQUENCY_LABELS } from './format';
import { useSaveMonitoringSettings } from './useMonitoring';

// Labels, defaults and bounds for input hints only: the search-console function and the database validate them again
// (supabase/functions/_shared/seo/monitoring/thresholds.ts, monitor-v1).
export const MONITORING_FIELDS = [
  { key: 'change_ratio', label: 'Relative change', hint: '0.25 = a change of 25% or more', fallback: 0.25, min: 0.1, max: 0.9, step: 0.05 },
  { key: 'site_min_clicks', label: 'Site: minimum clicks', hint: 'Below this, site clicks are not evaluated', fallback: 20, min: 5, max: 100_000, step: 1 },
  { key: 'site_min_impressions', label: 'Site: minimum impressions', hint: 'Also needed for site CTR and position', fallback: 200, min: 50, max: 1_000_000, step: 1 },
  { key: 'subject_min_clicks', label: 'Page or query: minimum clicks', hint: 'Per page or query', fallback: 10, min: 3, max: 100_000, step: 1 },
  { key: 'subject_min_impressions', label: 'Page or query: minimum impressions', hint: 'Per page or query', fallback: 100, min: 20, max: 1_000_000, step: 1 },
  { key: 'position_change', label: 'Position change', hint: 'In positions (impression-weighted average)', fallback: 2, min: 0.5, max: 20, step: 0.5 },
] as const;

type Values = Record<string, string>;

/** Only values that differ from the engine default are stored as overrides; empty fields keep the default. */
export function monitoringOverrides(values: Values): { overrides: Record<string, number>; invalid: string[] } {
  const overrides: Record<string, number> = {};
  const invalid: string[] = [];
  for (const field of MONITORING_FIELDS) {
    const text = (values[field.key] ?? '').trim();
    if (!text) continue;
    const value = Number(text);
    if (!Number.isFinite(value) || value < field.min || value > field.max || (field.step === 1 && !Number.isInteger(value))) invalid.push(field.label);
    else if (value !== field.fallback) overrides[field.key] = value;
  }
  return { overrides, invalid };
}

export function MonitoringSettings({ projectId, status, onDone }: { projectId: string; status: MonitoringStatus; onDone: () => void }) {
  const saved = status.settings;
  const [enabled, setEnabled] = useState(saved.enabled);
  const [frequency, setFrequency] = useState<Frequency>(saved.frequency);
  const [values, setValues] = useState<Values>(() => Object.fromEntries(MONITORING_FIELDS.map((field) =>
    [field.key, saved.thresholds[field.key] !== undefined ? String(saved.thresholds[field.key]) : ''])));
  const [problem, setProblem] = useState<string | null>(null);
  const save = useSaveMonitoringSettings(projectId);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const { overrides, invalid } = monitoringOverrides(values);
    setProblem(invalid.length ? `Check: ${invalid.join('; ')}.` : null);
    if (!invalid.length) save.mutate({ enabled, frequency, thresholds: overrides }, { onSuccess: onDone });
  };
  return (
    <form className="space-y-5 rounded-lg bg-subtle p-4" onSubmit={submit} aria-label="Monitoring settings">
      <div className="flex flex-wrap items-center gap-x-8 gap-y-3">
        <label className="flex items-center gap-2 text-sm text-primary">
          <Switch checked={enabled} onCheckedChange={setEnabled} aria-describedby="monitoring-enabled-hint" />
          Scheduled synchronization
        </label>
        <label className="flex items-center gap-2 text-sm text-primary">
          Frequency
          <NativeSelect value={frequency} disabled={!enabled} onChange={(event) => setFrequency(event.target.value as Frequency)}>
            {FREQUENCIES.map((item) => <option key={item} value={item}>{FREQUENCY_LABELS[item]}</option>)}
          </NativeSelect>
        </label>
      </div>
      <p id="monitoring-enabled-hint" className="text-xs text-secondary">
        Each scheduled run collects only the final days not collected yet (Google publishes final data 2–3 days late), then re-evaluates
        the rules. At most 10 scheduled runs per organization and 12 runs per project a day.
      </p>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {MONITORING_FIELDS.map((field) => (
          <label key={field.key} className="space-y-1 text-xs">
            <span className="block font-medium text-primary">{field.label}</span>
            <Input type="number" inputMode="decimal" min={field.min} max={field.max} step={field.step} placeholder={String(field.fallback)}
              value={values[field.key] ?? ''} onChange={(event) => setValues({ ...values, [field.key]: event.target.value })} />
            <span className="block text-muted">{field.hint} · {field.min}–{field.max} · default {field.fallback}</span>
          </label>
        ))}
      </div>
      <p className="text-xs text-secondary">
        Fixed minimums always apply: a change of fewer than 5 clicks or 50 impressions is never an alert, and a change must hold on at
        least 5 of 7 days compared with the same weekday.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" loading={save.isPending}>{save.isPending ? 'Saving…' : 'Save settings'}</Button>
        <Button type="button" variant="outline" disabled={save.isPending}
          onClick={() => setValues(Object.fromEntries(MONITORING_FIELDS.map((field) => [field.key, ''])))}>Use defaults</Button>
        <Button type="button" variant="ghost" onClick={onDone}>Cancel</Button>
      </div>
      {(problem || save.error) && <p role="alert" className="text-xs text-critical">{problem ?? errorMessage(save.error, 'Could not save the monitoring settings.')}</p>}
    </form>
  );
}
