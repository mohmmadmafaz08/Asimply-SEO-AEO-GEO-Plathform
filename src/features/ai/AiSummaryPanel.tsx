import { Link } from 'react-router-dom';
import { Section } from '@/src/components/shared/Section';
import { projectPath } from '@/src/features/workspace/sections';
import type { AiGeneration } from '@/src/lib/api/aiSchemas';
import { AiResultBody, GenerateButton, useAiResult } from './components/AiGeneration';
import { AiLabel } from './components/AiMeta';
import { EvidenceChips, withLabels } from './components/Evidence';
import { AI_LIST_CLASS, RecommendationCard } from './components/RecommendationCard';

function Summary({ generation, projectId }: { generation: AiGeneration<'summary'>; projectId: string }) {
  const { output, sources } = generation;
  const evidence = (refs: string[]) => <EvidenceChips projectId={projectId} refs={refs} sources={sources} />;
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-[minmax(0,1fr)] gap-x-12 gap-y-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="space-y-2">
          <p className="text-lg font-semibold text-primary">{withLabels(output.headline, sources)}</p>
          {output.overview && <p className="text-sm text-secondary">{withLabels(output.overview, sources)}</p>}
          {evidence(output.overview_refs)}
        </div>
        <div className="space-y-5">
          <div className="space-y-1.5">
            <h3 className="text-sm font-semibold text-primary">Search visibility</h3>
            <p className="text-sm text-secondary">{withLabels(output.visibility.statement, sources)}</p>
            {evidence(output.visibility.evidence)}
          </div>
          {output.strengths.length > 0 && (
            <div className="space-y-1.5">
              <h3 className="text-sm font-semibold text-primary">Strengths</h3>
              <ul className="space-y-2.5">
                {output.strengths.map((item, index) => (
                  <li key={index} className="space-y-1 text-sm text-secondary">
                    <p>{withLabels(item.text, sources)}</p>
                    {evidence(item.evidence)}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </div>
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-primary">Priorities</h3>
          <Link to={projectPath(projectId, 'action-plan')} className="text-sm font-medium text-accent hover:underline">Open the Action Plan</Link>
        </div>
        {output.priorities.length === 0 ? <p className="text-sm text-secondary">No priority was supported by the evidence.</p> : (
          <div className={AI_LIST_CLASS}>
            {output.priorities.map((item, index) => <RecommendationCard key={index} item={item} sources={sources} projectId={projectId} />)}
          </div>
        )}
      </div>
      {output.missing_data.length > 0 && (
        <div className="space-y-1">
          <h3 className="text-sm font-semibold text-primary">What would sharpen this summary</h3>
          <ul className="list-disc space-y-0.5 pl-5 text-sm text-secondary">
            {output.missing_data.map((item) => <li key={item}>{item}</li>)}
          </ul>
        </div>
      )}
    </div>
  );
}

/** AI Business SEO Summary (Overview tab). Generated only when the user asks; the last result is stored and reused. */
export function AiSummaryPanel({ projectId }: { projectId: string }) {
  const result = useAiResult(projectId, 'summary');
  return (
    <Section title="Business SEO Summary" label="AI Business SEO Summary" meta={<AiLabel />}
      description="Written by AI from this project's audit, Search Console data and business context. Every point cites its evidence."
      actions={<GenerateButton result={result} idleLabel="Generate summary" />}>
      <AiResultBody result={result} pendingText="Analysing the project evidence. This usually takes 10 to 40 seconds."
        loadingLabel="Loading AI summary" loadError="Could not load the stored summary."
        empty={`No AI summary has been generated for this project yet.${result.gate.canRun ? ' Generate one to get a plain-language reading of the evidence.' : ''}`}>
        {(generation) => <Summary generation={generation} projectId={projectId} />}
      </AiResultBody>
    </Section>
  );
}
