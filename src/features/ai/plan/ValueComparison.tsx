import type { ReactNode } from 'react';
import { Textarea } from '@/src/components/ui/textarea';
import type { TaskExecution, TaskWarning } from '@/src/lib/api/aiSchemas';
import { SerpPreview } from '../optimize/SerpPreview';
import { FIELD_LABELS, ILLUSTRATION_LABEL, valueCount } from './executionState';

type Field = TaskExecution['field'];

function Count({ id, field, value }: { id?: string; field: Field; value: string }) {
  const count = valueCount(field, value);
  return <p id={id} className={`text-xs tabular-nums ${count.withinGuide ? 'text-muted' : 'text-medium'}`}>{count.text}</p>;
}

/** Warnings the server raised for the value. They need review; length outside the guide is never a refusal. */
export function ReviewWarnings({ warnings }: { warnings: TaskWarning[] }) {
  if (warnings.length === 0) return null;
  return (
    <div role="note" aria-label="Needs review" className="space-y-1 rounded-md border border-line bg-surface p-3">
      <p className="text-xs font-medium text-primary">Needs review</p>
      <ul className="list-disc space-y-0.5 pl-5 text-xs text-secondary">
        {warnings.map((warning) => <li key={`${warning.code}:${warning.message}`} className="break-words">{warning.message}</li>)}
      </ul>
      <p className="text-xs text-muted">Warnings are guidance, not limits. Review them before approving.</p>
    </div>
  );
}

/**
 * The current value next to the proposed one, with character counts and search-result illustrations.
 * current: undefined when it was not read (no connection, or a viewer), null when the field is empty.
 */
export function ValueComparison({ field, pageUrl, current, currentNote, proposed, editable, onChange, problems, warnings, inputId }: {
  field: Field; pageUrl: string; current: string | null | undefined; currentNote: ReactNode; proposed: string; editable: boolean;
  onChange: (value: string) => void; problems: string[]; warnings: TaskWarning[]; inputId: string;
}) {
  const label = FIELD_LABELS[field];
  const lower = label.charAt(0).toLowerCase() + label.slice(1);
  const preview = (value: string | null) => ({ title: field === 'title' ? value : undefined, description: field === 'description' ? value : undefined });
  return (
    <div className="space-y-4 rounded-lg bg-subtle p-4">
      <div className="grid gap-4 md:grid-cols-2">
        <div className="min-w-0 space-y-1">
          <p className="text-xs text-muted">Current {lower}</p>
          <p className="whitespace-pre-line break-words text-sm text-primary">
            {current === undefined ? <em className="text-muted">Not read</em> : current ? current : <em className="text-muted">Not set</em>}
          </p>
          {current ? <Count field={field} value={current} /> : null}
          <p className="text-xs text-muted">{currentNote}</p>
        </div>
        <div className="min-w-0 space-y-1">
          {editable ? (
            <>
              <label htmlFor={inputId} className="text-xs text-muted">Proposed {lower} (editable)</label>
              <Textarea id={inputId} value={proposed} rows={field === 'title' ? 2 : 4} maxLength={1200} aria-describedby={`${inputId}-count`}
                aria-invalid={problems.length > 0 || undefined} onChange={(event) => onChange(event.target.value)} />
            </>
          ) : (
            <>
              <p className="text-xs text-muted">Proposed {lower}</p>
              <p className="whitespace-pre-line break-words text-sm text-primary">{proposed || <em className="text-muted">No value proposed yet</em>}</p>
            </>
          )}
          {proposed.trim() && <Count id={`${inputId}-count`} field={field} value={proposed} />}
          {problems.map((problem) => <p key={problem} className="text-xs text-critical">{problem}</p>)}
        </div>
      </div>
      <ReviewWarnings warnings={warnings} />
      <div className="grid gap-3 md:grid-cols-2">
        {current !== undefined && <SerpPreview label={`Current value · ${ILLUSTRATION_LABEL}`} url={pageUrl} {...preview(current)} />}
        {proposed.trim() && <SerpPreview label={`Proposed value · ${ILLUSTRATION_LABEL}`} url={pageUrl} {...preview(proposed.trim())} />}
      </div>
    </div>
  );
}
