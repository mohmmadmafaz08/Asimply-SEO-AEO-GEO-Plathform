import type { ReactNode } from 'react';
import type { AiRecommendation, AiSource, Basis } from '@/src/lib/api/aiSchemas';
import { PriorityPill } from '@/src/features/seo/components/primitives';
import { BasisLabel } from './AiMeta';
import { EvidenceChips, withLabels } from './Evidence';

type Item = Omit<AiRecommendation, 'priority'> & { priority?: AiRecommendation['priority']; basis: Basis };

/** Wraps a list of recommendations: one rule between items instead of a box around each. */
export const AI_LIST_CLASS = 'divide-y divide-line border-y border-line';

/** One labelled fact: the label in its own column, so a list of facts can be scanned. */
export function Fact({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div className="grid gap-x-4 gap-y-0.5 sm:grid-cols-[136px_minmax(0,1fr)]">
      <dt className="text-xs leading-5 text-muted">{label}</dt>
      <dd className="min-w-0 whitespace-pre-line break-words text-sm text-primary">{children}</dd>
    </div>
  );
}

/** One AI recommendation: problem, why it matters, the improvement, where, evidence, how to do it and how to check it. */
export function RecommendationCard({ item, sources, projectId, actions, facts, extra }: {
  item: Item; sources: AiSource[]; projectId: string; actions?: ReactNode;
  /** More labelled facts (Fact elements), after the improvement. */
  facts?: ReactNode;
  /** Content between the facts and the evidence, for example the current and proposed text. */
  extra?: ReactNode;
}) {
  const label = (value: string) => withLabels(value, sources);
  return (
    <article className="space-y-3 py-4">
      <header className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h3 className="min-w-0 flex-1 basis-60 text-base font-semibold text-primary">{label(item.title)}</h3>
        <div className="flex flex-wrap items-center gap-3">
          {item.priority && <PriorityPill priority={item.priority} />}
          <BasisLabel basis={item.basis} />
        </div>
      </header>
      <dl className="space-y-2">
        <Fact label="Finding">{label(item.problem)}</Fact>
        <Fact label="Why it matters">{label(item.why_it_matters)}</Fact>
        <Fact label="Improvement">{label(item.improvement)}</Fact>
        {item.affected && <Fact label="Page or service">{label(item.affected)}</Fact>}
        {facts}
      </dl>
      {extra}
      <details>
        <summary className="w-fit text-xs font-medium text-accent hover:underline">How to implement and verify</summary>
        <dl className="mt-2 space-y-2">
          <Fact label="Implement">{label(item.how_to_implement)}</Fact>
          <Fact label="Verify">{label(item.how_to_verify)}</Fact>
        </dl>
      </details>
      <EvidenceChips projectId={projectId} refs={item.evidence} sources={sources} />
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </article>
  );
}
