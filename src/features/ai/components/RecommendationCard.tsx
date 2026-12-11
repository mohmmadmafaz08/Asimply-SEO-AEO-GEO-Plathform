import type { ReactNode } from 'react';
import type { AiRecommendation, AiSource, Basis } from '@/src/lib/api/aiSchemas';
import { PriorityPill } from '@/src/features/seo/components/primitives';
import { BasisLabel } from './AiMeta';
import { EvidenceChips, withLabels } from './Evidence';

type Item = Omit<AiRecommendation, 'priority'> & { priority?: AiRecommendation['priority']; basis: Basis };

function Part({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-[11px] font-medium uppercase tracking-wide text-[var(--text-muted)]">{label}</dt>
      <dd className="mt-0.5 whitespace-pre-line text-[13px] leading-5 text-[var(--text-primary)]">{children}</dd>
    </div>
  );
}

/** One AI recommendation: problem, why it matters, the improvement, where, evidence, how to do it and how to check it. */
export function RecommendationCard({ item, sources, projectId, actions, extra }: {
  item: Item; sources: AiSource[]; projectId: string; actions?: ReactNode; extra?: ReactNode;
}) {
  const label = (value: string) => withLabels(value, sources);
  return (
    <article className="space-y-3 rounded-[8px] border border-[var(--border)] p-3.5">
      <header className="flex flex-wrap items-start justify-between gap-2">
        <h3 className="min-w-0 flex-1 text-[14px] font-semibold leading-5 text-[var(--text-primary)]">{label(item.title)}</h3>
        <div className="flex flex-wrap items-center gap-1.5">
          {item.priority && <PriorityPill priority={item.priority} />}
          <BasisLabel basis={item.basis} />
        </div>
      </header>
      <dl className="space-y-2.5">
        <Part label="Problem or opportunity">{label(item.problem)}</Part>
        <Part label="Why it matters for this business">{label(item.why_it_matters)}</Part>
        <Part label="Improvement">{label(item.improvement)}</Part>
        {item.affected && <Part label="Affected page or service">{label(item.affected)}</Part>}
        {extra}
      </dl>
      <details className="group">
        <summary className="cursor-pointer text-[12px] font-medium text-[var(--accent)]">How to implement and verify</summary>
        <dl className="mt-2 space-y-2.5">
          <Part label="How to implement">{label(item.how_to_implement)}</Part>
          <Part label="How to verify">{label(item.how_to_verify)}</Part>
        </dl>
      </details>
      <EvidenceChips projectId={projectId} refs={item.evidence} sources={sources} />
      {actions && <div className="flex flex-wrap gap-2 border-t border-[var(--border)] pt-3">{actions}</div>}
    </article>
  );
}
