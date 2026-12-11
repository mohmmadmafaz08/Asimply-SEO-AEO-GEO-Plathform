import { useState } from 'react';
import { DetailSection } from '@/src/features/audit/components/primitives';
import { AiResultBody, GenerateButton, useAiResult } from '../components/AiGeneration';
import { AiLabel } from '../components/AiMeta';
import { AI_LIST_CLASS } from '../components/RecommendationCard';
import { SavedSuggestions } from './SavedSuggestions';
import { SuggestionCard } from './SuggestionCard';

/** AI On-Page Optimizer for one audited page (page drawer). Suggestions are proposals; nothing is written to the site. */
export function OptimizePanel({ projectId, pageKey, canEdit }: { projectId: string; pageKey: string; canEdit: boolean }) {
  const result = useAiResult(projectId, 'optimize', pageKey);
  const [dismissed, setDismissed] = useState<Set<string>>(new Set());
  return (
    <DetailSection title="AI On-Page Optimizer">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 basis-64 space-y-1">
          <AiLabel />
          <p className="text-sm text-secondary">Ready-to-use titles, descriptions and headings for this page, from its audit data and your business context.</p>
        </div>
        <GenerateButton result={result} idleLabel="Suggest improvements" />
      </div>
      <AiResultBody result={result} pendingText="Writing suggestions for this page…" loadingLabel="Loading stored suggestions"
        loadError="Could not load stored suggestions." empty="No AI suggestions for this page yet.">
        {(generation) => {
          const key = (index: number) => `${generation.id}:${index}`;
          const visible = generation.output.suggestions.map((item, index) => ({ item, index })).filter(({ index }) => !dismissed.has(key(index)));
          return (
            <div className="space-y-3">
              {generation.output.page_intent && (
                <p className="text-sm text-primary"><span className="font-medium">Search intent this page should serve: </span>{generation.output.page_intent}</p>
              )}
              {visible.length === 0 ? <p className="text-sm text-secondary">No suggestion to show (all dismissed, or none was supported by the evidence).</p> : (
                <div className={AI_LIST_CLASS}>
                  {visible.map(({ item, index }) => (
                    <SuggestionCard key={key(index)} projectId={projectId} generationId={generation.id} index={index} item={item}
                      sources={generation.sources} canEdit={canEdit} onDismiss={() => setDismissed((current) => new Set(current).add(key(index)))} />
                  ))}
                </div>
              )}
            </div>
          );
        }}
      </AiResultBody>
      <div className="space-y-2 pt-3">
        <h4 className="text-sm font-medium text-primary">Saved for this page</h4>
        <SavedSuggestions projectId={projectId} pageKey={pageKey} canEdit={canEdit} empty="No saved suggestion for this page." />
      </div>
    </DetailSection>
  );
}
