import type { AiGeneration } from '@/src/lib/api/aiSchemas';
import { DetailSection } from '@/src/features/audit/components/primitives';
import { PriorityPill } from '@/src/features/seo/components/primitives';
import { AiResultBody, GenerateButton, useAiResult } from './components/AiGeneration';
import { AiLabel } from './components/AiMeta';
import { EvidenceChips, withLabels } from './components/Evidence';

function Advice({ generation, projectId }: { generation: AiGeneration<'recovery'>; projectId: string }) {
  const { output, sources } = generation;
  const evidence = (refs: string[]) => <EvidenceChips projectId={projectId} refs={refs} sources={sources} />;
  return (
    <div className="space-y-5 text-sm">
      <div className="space-y-1.5"><p className="text-primary">{withLabels(output.summary, sources)}</p>{evidence(output.summary_refs)}</div>
      {output.facts.length > 0 && (
        <div className="space-y-1.5">
          <h4 className="font-medium text-primary">Facts from the evidence</h4>
          <ul className="space-y-2">{output.facts.map((item, index) => <li key={index} className="space-y-1 text-secondary"><p>{withLabels(item.text, sources)}</p>{evidence(item.evidence)}</li>)}</ul>
        </div>
      )}
      <div className="space-y-1.5">
        <h4 className="font-medium text-primary">Hypotheses to check</h4>
        <p className="text-xs text-muted">Hypotheses, not findings. The server removed any cause, penalty, competitor claim or timeline stated as fact.</p>
        {output.hypotheses.length === 0 ? <p className="text-secondary">No hypothesis was supported well enough to list.</p> : (
          <ul className="space-y-2.5">
            {output.hypotheses.map((item, index) => (
              <li key={index} className="space-y-1 text-secondary">
                <p className="text-primary">{withLabels(item.hypothesis, sources)}</p><p>How to check: {withLabels(item.how_to_check, sources)}</p>{evidence(item.evidence)}
              </li>
            ))}
          </ul>
        )}
      </div>
      {output.actions.length > 0 && (
        <div className="space-y-1.5">
          <h4 className="font-medium text-primary">Suggested actions</h4>
          <ul className="space-y-2.5">
            {output.actions.map((item, index) => (
              <li key={index} className="space-y-1 rounded-lg border border-line px-3 py-2 text-secondary">
                <p className="flex flex-wrap items-center gap-2"><PriorityPill priority={item.priority} /><span className="font-medium text-primary">{item.title}</span></p>
                <p>{withLabels(item.action, sources)}</p><p>Why: {withLabels(item.why, sources)}</p><p>Verify: {withLabels(item.verification, sources)}</p>
                {evidence(item.evidence)}
              </li>
            ))}
          </ul>
        </div>
      )}
      {output.cannot_tell.length > 0 && (
        <div className="space-y-1">
          <h4 className="font-medium text-primary">What the data cannot tell</h4>
          <ul className="list-disc space-y-0.5 pl-5 text-secondary">{output.cannot_tell.map((item) => <li key={item}>{item}</li>)}</ul>
        </div>
      )}
    </div>
  );
}

/** Optional AI reading of one assessed update. Generated only on request; the deterministic plan above stays the source of truth. */
export function RecoveryAdvisor({ projectId, updateId }: { projectId: string; updateId: string }) {
  const result = useAiResult(projectId, 'recovery', updateId);
  return (
    <DetailSection title="AI Recovery Advisor (optional)">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <AiLabel />
        <GenerateButton result={result} idleLabel="Get recovery advice" />
      </div>
      <AiResultBody result={result} pendingText="Reading the assessment and investigation. This usually takes 10 to 40 seconds."
        loadingLabel="Loading the recovery advice" loadError="Could not load the stored advice."
        empty={`No AI advice has been generated for this update.${result.gate.canRun ? ' The deterministic plan above is complete without it.' : ''}`}>
        {(generation) => <Advice generation={generation} projectId={projectId} />}
      </AiResultBody>
    </DetailSection>
  );
}
