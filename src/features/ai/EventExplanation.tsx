import type { AiGeneration } from '@/src/lib/api/aiSchemas';
import { DetailSection } from '@/src/features/audit/components/primitives';
import { AiResultBody, GenerateButton, useAiResult } from './components/AiGeneration';
import { AiLabel } from './components/AiMeta';
import { EvidenceChips, withLabels } from './components/Evidence';
import { AI_LIST_CLASS, RecommendationCard } from './components/RecommendationCard';

function Explanation({ generation, projectId }: { generation: AiGeneration<'event'>; projectId: string }) {
  const { output, sources } = generation;
  const evidence = (refs: string[]) => <EvidenceChips projectId={projectId} refs={refs} sources={sources} />;
  const facts = [...output.affected, ...output.evidence_points];
  return (
    <div className="space-y-5 text-sm">
      <div className="space-y-1.5">
        <p className="text-primary">{withLabels(output.what_happened, sources)}</p>
        {output.timing && <p className="text-secondary">{withLabels(output.timing, sources)}</p>}
        {evidence(output.what_happened_refs)}
      </div>
      {facts.length > 0 && (
        <div className="space-y-1.5">
          <h4 className="font-medium text-primary">What the evidence shows</h4>
          <ul className="space-y-2">
            {facts.map((item, index) => <li key={index} className="space-y-1 text-secondary"><p>{withLabels(item.text, sources)}</p>{evidence(item.evidence)}</li>)}
          </ul>
        </div>
      )}
      <div className="space-y-1.5">
        <h4 className="font-medium text-primary">Possible explanations to check</h4>
        <p className="text-xs text-muted">Hypotheses, not findings. The server removed any cause stated as fact.</p>
        {output.possible_explanations.length === 0 ? <p className="text-secondary">No explanation was supported well enough to list.</p> : (
          <ul className="space-y-2.5">
            {output.possible_explanations.map((item, index) => (
              <li key={index} className="space-y-1 text-secondary">
                <p className="text-primary">{withLabels(item.explanation, sources)}</p>
                <p>How to check: {withLabels(item.how_to_check, sources)}</p>
                {evidence(item.evidence)}
              </li>
            ))}
          </ul>
        )}
      </div>
      {output.next_steps.length > 0 && (
        <div className="space-y-1.5">
          <h4 className="font-medium text-primary">Next steps</h4>
          <div className={AI_LIST_CLASS}>
            {output.next_steps.map((item, index) => <RecommendationCard key={index} item={item} sources={sources} projectId={projectId} />)}
          </div>
        </div>
      )}
      {output.unknowns.length > 0 && (
        <div className="space-y-1">
          <h4 className="font-medium text-primary">What the data cannot tell</h4>
          <ul className="list-disc space-y-0.5 pl-5 text-secondary">{output.unknowns.map((item) => <li key={item}>{item}</li>)}</ul>
        </div>
      )}
    </div>
  );
}

/** Optional AI reading of one alert. Generated only on request; the deterministic evidence above stays the source of truth. */
export function EventExplanation({ projectId, eventId }: { projectId: string; eventId: string }) {
  const result = useAiResult(projectId, 'event', eventId);
  return (
    <DetailSection title="AI explanation (optional)">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <AiLabel />
        <GenerateButton result={result} idleLabel="Explain this alert" />
      </div>
      <AiResultBody result={result} pendingText="Reading the alert evidence. This usually takes 10 to 40 seconds."
        loadingLabel="Loading the AI explanation" loadError="Could not load the stored explanation."
        empty={`No AI explanation has been generated for this alert.${result.gate.canRun ? ' The evidence and investigation steps above are complete without it.' : ''}`}>
        {(generation) => <Explanation generation={generation} projectId={projectId} />}
      </AiResultBody>
    </DetailSection>
  );
}
