import type { ReactNode } from 'react';
import { Notice } from '@/src/components/shared/Notice';
import { Badge } from '@/src/components/ui/badge';
import type { AiGeneration, AiStatus, Basis } from '@/src/lib/api/aiSchemas';
import { formatDateTime } from '@/src/lib/utils';

/** AI-generated content is always labelled, and kept visually apart from measured data. */
export function AiLabel({ children = 'AI-generated' }: { children?: ReactNode }) {
  return <Badge>{children}</Badge>;
}

const BASIS_TEXT: Record<Basis, { label: string; title: string }> = {
  measured: { label: 'Measured data', title: 'Based on Google Search Console data.' },
  observed: { label: 'Audit data', title: 'Based on Website Audit checks of the pages.' },
  inferred: { label: 'AI judgement', title: 'The AI\'s own judgement from the evidence; review before acting.' },
};

export function BasisLabel({ basis }: { basis: Basis }) {
  const text = BASIS_TEXT[basis];
  return <span title={text.title} className="whitespace-nowrap text-xs text-muted">{text.label}<span className="sr-only">. {text.title}</span></span>;
}

/** Provider, model, dates, freshness and what the server removed. */
export function GenerationMeta({ generation }: { generation: AiGeneration }) {
  const removed = generation.rejectedItems;
  return (
    <div className="space-y-2">
      {generation.stale && (
        <Notice tone="warning" role="status">
          The project data (audit, sync or business context) or Asimply's AI checks changed after this was generated. Regenerate to use the current data and checks.
        </Notice>
      )}
      {removed > 0 && (
        <p className="text-xs text-secondary">
          {removed} AI item{removed === 1 ? ' was' : 's were'} removed because the evidence did not support {removed === 1 ? 'it' : 'them'}.
        </p>
      )}
      <p className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
        <span>Generated {formatDateTime(generation.createdAt)}</span>
        {generation.evidenceAsOf && <span>Evidence as of {formatDateTime(generation.evidenceAsOf)}</span>}
        <span>Model: <span className="font-mono">{generation.model}</span> ({generation.provider})</span>
        <span>Prompt {generation.promptVersion}</span>
      </p>
    </div>
  );
}

export function Limitations({ items }: { items: string[] }) {
  if (items.length === 0) return null;
  return (
    <details className="text-xs text-secondary">
      <summary className="w-fit font-medium hover:text-primary">Data limitations ({items.length})</summary>
      <ul className="mt-1.5 list-disc space-y-0.5 pl-5">{items.map((item) => <li key={item}>{item}</li>)}</ul>
    </details>
  );
}

export function UsageText({ status }: { status: AiStatus }) {
  if (status.availability.status !== 'ready') return null;
  return (
    <p className="text-xs text-muted">
      {status.usage.usedProject} of {status.usage.projectLimit} AI requests used for this project in the last 24 hours
    </p>
  );
}

export function GateNote({ reason }: { reason: string | null }) {
  if (!reason) return null;
  return <p className="text-sm text-secondary" role="note">{reason}</p>;
}
