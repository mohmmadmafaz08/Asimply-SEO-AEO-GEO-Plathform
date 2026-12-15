import { useState } from 'react';
import { Section } from '@/src/components/shared/Section';
import type { AiGeneration, CompetitiveImprovement } from '@/src/lib/api/aiSchemas';
import { AiResultBody, GenerateButton, useAiResult } from '@/src/features/ai/components/AiGeneration';
import { AiLabel } from '@/src/features/ai/components/AiMeta';
import { EvidenceChips, withLabels } from '@/src/features/ai/components/Evidence';
import { AI_LIST_CLASS } from '@/src/features/ai/components/RecommendationCard';
import { SuggestionCard } from '@/src/features/ai/optimize/SuggestionCard';
import { HORIZON_LABELS } from '@/src/features/ai/plan/taskStatus';
import { BriefCard } from '@/src/features/ai/StrategyPanel';
import type { CompetitorView } from '../view';

/** An improvement in the shape the shared suggestion card reads, so editing, copying and saving work the same everywhere. */
const asSuggestion = (item: CompetitiveImprovement) => ({ ...item, kind: 'content_improvement' as const, proposed: item.improvement, alternatives: [], assumptions: [], current: null, page_url: '' });

function Strategy({ generation, view }: { generation: AiGeneration<'competitive'>; view: CompetitorView }) {
  const { output, sources } = generation;
  const [hidden, setHidden] = useState<number[]>([]);
  const evidence = (refs: string[]) => <EvidenceChips projectId={view.projectId} refs={refs} sources={sources} />;
  const improvements = output.improvements.map((item, index) => ({ item, index })).filter(({ index }) => !hidden.includes(index));
  return (
    <div className="space-y-8 text-sm">
      <div className="space-y-1.5"><p className="max-w-3xl text-primary">{withLabels(output.summary, sources)}</p>{evidence(output.summary_refs)}</div>
      {output.positioning.length > 0 && (
        <section aria-label="How the websites present themselves" className="space-y-2">
          <h3 className="font-semibold text-primary">How the websites present themselves</h3>
          <ul className="space-y-2.5">{output.positioning.map((item, index) => <li key={index} className="space-y-1 text-secondary"><p>{withLabels(item.text, sources)}</p>{evidence(item.evidence)}</li>)}</ul>
        </section>
      )}
      {output.differentiation.length > 0 && (
        <section aria-label="Ways to stand apart" className="space-y-2">
          <h3 className="font-semibold text-primary">Ways to stand apart</h3>
          <ul className="space-y-2.5">
            {output.differentiation.map((item, index) => (
              <li key={index} className="space-y-1"><p className="font-medium text-primary">{withLabels(item.idea, sources)}</p><p className="text-secondary">{withLabels(item.why, sources)}</p>{evidence(item.evidence)}</li>
            ))}
          </ul>
        </section>
      )}
      <section aria-label="Prioritised plan" className="space-y-1">
        <h3 className="font-semibold text-primary">Prioritised plan for your website</h3>
        <p className="text-secondary">Edit and save what you want to keep. A saved suggestion can become a task in the Action Plan.</p>
        {output.improvements.length === 0 ? <p className="text-secondary">No improvement was supported by the evidence.</p> : (
          <div className={AI_LIST_CLASS}>
            {improvements.map(({ item, index }) => (
              <div key={`${generation.id}-${index}`}>
                <p className="pt-4 text-xs font-medium text-secondary">{HORIZON_LABELS[item.horizon]}</p>
                <SuggestionCard projectId={view.projectId} generationId={generation.id} index={index} item={asSuggestion(item)} sources={sources} canEdit={view.canEdit}
                  onDismiss={() => setHidden((current) => [...current, index])} />
              </div>
            ))}
          </div>
        )}
      </section>
      {output.briefs.length > 0 && (
        <section aria-label="Page briefs" className="space-y-1">
          <h3 className="font-semibold text-primary">Page briefs</h3>
          <div className={AI_LIST_CLASS}>
            {output.briefs.map((brief, index) => <BriefCard key={`${brief.title}-${index}`} brief={brief} index={index} generation={generation} projectId={view.projectId} canEdit={view.canEdit} />)}
          </div>
        </section>
      )}
      {output.cannot_tell.length > 0 && (
        <section aria-label="What this comparison cannot tell" className="space-y-1">
          <h3 className="font-semibold text-primary">What this comparison cannot tell</h3>
          <ul className="list-disc space-y-0.5 pl-5 text-secondary">{output.cannot_tell.map((item) => <li key={item}>{item}</li>)}</ul>
        </section>
      )}
    </div>
  );
}

/** Optional AI reading of the stored comparison. Generated only on request; the rule-based opportunities do not need it. */
export function StrategistPanel({ view }: { view: CompetitorView }) {
  const result = useAiResult(view.projectId, 'competitive');
  return (
    <Section title="Competitive strategist" meta={<AiLabel />}
      description="An optional strategy written from the comparison and your business context. It can be wrong: check the evidence before you act. It never sees traffic, rankings or revenue of a competitor."
      actions={view.overview.report && <GenerateButton result={result} idleLabel="Write strategy" />}>
      <AiResultBody result={result} pendingText="Reading the comparison. This usually takes 10 to 40 seconds." loadingLabel="Loading the stored strategy"
        loadError="Could not load the stored strategy." empty={view.overview.report ? 'No strategy has been generated yet. The opportunities are complete without it.' : 'Analyse your competitors first. The strategy is written from that comparison.'}>
        {(generation) => <Strategy generation={generation} view={view} />}
      </AiResultBody>
    </Section>
  );
}
