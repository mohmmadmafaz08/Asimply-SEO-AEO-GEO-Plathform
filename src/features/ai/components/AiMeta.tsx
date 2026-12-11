import type { ReactNode } from 'react';
import { AlertTriangle, Info, Sparkles } from 'lucide-react';
import type { AiGeneration, AiStatus, Basis } from '@/src/lib/api/aiSchemas';
import { formatDateTime } from '@/src/lib/utils';
import { cn } from '@/src/lib/utils';

/** AI-generated content is always labelled, and kept visually apart from measured data. */
export function AiLabel({ children = 'AI-generated' }: { children?: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-[4px] border border-[var(--border)] bg-[var(--surface-subtle)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--text-primary)]">
      <Sparkles className="h-3 w-3" aria-hidden="true" />{children}
    </span>
  );
}

const BASIS_TEXT: Record<Basis, { label: string; title: string }> = {
  measured: { label: 'Measured data', title: 'Based on Google Search Console data.' },
  observed: { label: 'Audit data', title: 'Based on Website Audit checks of the pages.' },
  inferred: { label: 'AI judgement', title: 'The AI\'s own judgement from the evidence; review before acting.' },
};

export function BasisLabel({ basis }: { basis: Basis }) {
  const text = BASIS_TEXT[basis];
  return (
    <span title={text.title} className={cn('inline-flex items-center rounded-[4px] px-1.5 py-0.5 text-[11px] font-medium',
      basis === 'measured' ? 'bg-[var(--accent-soft)] text-[var(--accent)]' : 'border border-[var(--border)] text-[var(--text-secondary)]')}>
      {text.label}<span className="sr-only">. {text.title}</span>
    </span>
  );
}

/** Provider, model, dates, freshness and what the server removed. */
export function GenerationMeta({ generation }: { generation: AiGeneration }) {
  const removed = generation.rejectedItems;
  return (
    <div className="space-y-2">
      <p className="flex flex-wrap gap-x-3 gap-y-1 text-[12px] text-[var(--text-secondary)]">
        <span>Generated {formatDateTime(generation.createdAt)}</span>
        <span>Model: <span className="font-mono">{generation.model}</span> ({generation.provider})</span>
        {generation.evidenceAsOf && <span>Evidence as of {formatDateTime(generation.evidenceAsOf)}</span>}
        <span>Prompt {generation.promptVersion}</span>
      </p>
      {generation.stale && (
        <p role="status" className="flex items-start gap-1.5 rounded-[6px] border border-[var(--medium)]/40 bg-[var(--surface-subtle)] p-2 text-[12px] text-[var(--text-primary)]">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          The project data (audit, sync or business context) or Asimply's AI checks changed after this was generated. Regenerate to use the current data and checks.
        </p>
      )}
      {removed > 0 && (
        <p className="flex items-start gap-1.5 text-[12px] text-[var(--text-secondary)]">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          {removed} AI item{removed === 1 ? ' was' : 's were'} removed because the evidence did not support {removed === 1 ? 'it' : 'them'}.
        </p>
      )}
    </div>
  );
}

export function Limitations({ items }: { items: string[] }) {
  if (items.length === 0) return null;
  return (
    <details className="text-[12px] text-[var(--text-secondary)]">
      <summary className="cursor-pointer font-medium text-[var(--text-primary)]">Data limitations ({items.length})</summary>
      <ul className="mt-1.5 list-disc space-y-0.5 pl-5">{items.map((item) => <li key={item}>{item}</li>)}</ul>
    </details>
  );
}

export function UsageText({ status }: { status: AiStatus }) {
  if (status.availability.status !== 'ready') return null;
  return (
    <span className="text-[12px] text-[var(--text-secondary)]">
      {status.usage.usedProject} of {status.usage.projectLimit} AI requests used for this project in the last 24 hours
    </span>
  );
}

export function GateNote({ reason }: { reason: string | null }) {
  if (!reason) return null;
  return <p className="text-[12px] text-[var(--text-secondary)]" role="note">{reason}</p>;
}
