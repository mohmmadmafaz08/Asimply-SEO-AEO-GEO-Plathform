import { useState } from 'react';
import { RefreshCw, Sparkles } from 'lucide-react';
import { Button } from '@/src/components/ui/button';
import { errorMessage } from '@/src/features/audit/useAudit';
import { DetailSection } from '@/src/features/audit/components/primitives';
import { InlineError, InlineLoading } from '@/src/features/audit/components/states';
import { aiGate } from '../links';
import { useAiStatus, useGenerate, useLatestGeneration } from '../useAi';
import { AiLabel, GateNote, GenerationMeta, Limitations, UsageText } from '../components/AiMeta';
import { SavedSuggestions } from './SavedSuggestions';
import { SuggestionCard } from './SuggestionCard';

/** AI On-Page Optimizer for one audited page (page drawer). Suggestions are proposals; nothing is written to the site. */
export function OptimizePanel({ projectId, pageKey, canEdit }: { projectId: string; pageKey: string; canEdit: boolean }) {
  const status = useAiStatus(projectId);
  const latest = useLatestGeneration(projectId, 'optimize', pageKey);
  const run = useGenerate(projectId, 'optimize', pageKey);
  const [dismissed, setDismissed] = useState<Set<string>>(new Set());
  const gate = aiGate(status.data);
  const generation = run.data?.generation ?? latest.data ?? null;
  const visible = generation?.output.suggestions.map((item, index) => ({ item, index }))
    .filter(({ index }) => !dismissed.has(`${generation.id}:${index}`)) ?? [];

  return (
    <DetailSection title="AI On-Page Optimizer">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1 basis-64 space-y-1">
          <AiLabel />
          <p className="text-[12px] text-[var(--text-secondary)]">Ready-to-use titles, descriptions and headings for this page, from its audit data and your business context.</p>
        </div>
        <div className="ml-auto flex shrink-0 flex-col items-end gap-1">
          <Button size="sm" variant={generation ? 'outline' : 'default'} disabled={!gate.canRun || run.isPending} onClick={() => run.mutate()}>
            {generation ? <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" /> : <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />}
            {run.isPending ? 'Generating…' : generation ? 'Regenerate' : 'Suggest improvements'}
          </Button>
          {status.data && <UsageText status={status.data} />}
        </div>
      </div>
      <GateNote reason={gate.reason} />
      {run.isError && <p role="alert" className="text-[13px] text-[var(--critical)]">{errorMessage(run.error, 'The AI request failed.')}</p>}
      {run.isPending && <p role="status" className="text-[12px] text-[var(--text-secondary)]">Writing suggestions for this page…</p>}
      {latest.isPending ? <InlineLoading label="Loading stored suggestions" />
        : latest.isError ? <InlineError message={errorMessage(latest.error, 'Could not load stored suggestions.')} onRetry={() => void latest.refetch()} />
        : !generation ? <p className="text-[13px] text-[var(--text-secondary)]">No AI suggestions for this page yet.</p>
        : (
          <div className="space-y-4">
            {generation.output.page_intent && (
              <p className="text-[13px] text-[var(--text-primary)]"><span className="font-medium">Search intent this page should serve: </span>{generation.output.page_intent}</p>
            )}
            {visible.length === 0 ? <p className="text-[13px] text-[var(--text-secondary)]">No suggestion to show (all dismissed, or none was supported by the evidence).</p>
              : visible.map(({ item, index }) => (
                <SuggestionCard key={`${generation.id}:${index}`} projectId={projectId} generationId={generation.id} index={index} item={item}
                  sources={generation.sources} canEdit={canEdit} onDismiss={() => setDismissed((current) => new Set(current).add(`${generation.id}:${index}`))} />
              ))}
            <Limitations items={generation.output.limitations} />
            <GenerationMeta generation={generation} />
          </div>
        )}
      <div className="space-y-2 border-t border-[var(--border)] pt-3">
        <p className="text-[12px] font-semibold text-[var(--text-primary)]">Saved for this page</p>
        <SavedSuggestions projectId={projectId} pageKey={pageKey} canEdit={canEdit} empty="No saved suggestion for this page." />
      </div>
    </DetailSection>
  );
}
