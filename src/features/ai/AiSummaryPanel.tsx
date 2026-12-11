import { Link } from 'react-router-dom';
import { RefreshCw, Sparkles } from 'lucide-react';
import { Button } from '@/src/components/ui/button';
import { Skeleton } from '@/src/components/ui/skeleton';
import { errorMessage } from '@/src/features/audit/useAudit';
import { InlineError } from '@/src/features/audit/components/states';
import { projectPath } from '@/src/features/workspace/sections';
import { aiGate } from './links';
import { useAiStatus, useGenerate, useLatestGeneration } from './useAi';
import { AiLabel, GateNote, GenerationMeta, Limitations, UsageText } from './components/AiMeta';
import { EvidenceChips, withLabels } from './components/Evidence';
import { RecommendationCard } from './components/RecommendationCard';

/** AI Business SEO Summary (Overview tab). Generated only when the user asks; the last result is stored and reused. */
export function AiSummaryPanel({ projectId }: { projectId: string }) {
  const status = useAiStatus(projectId);
  const latest = useLatestGeneration(projectId, 'summary');
  const run = useGenerate(projectId, 'summary');
  const gate = aiGate(status.data);
  const generation = run.data?.generation ?? latest.data ?? null;

  return (
    <section aria-label="AI Business SEO Summary" className="min-w-0 space-y-4 rounded-[10px] border border-[var(--border)] bg-[var(--bg)] p-4">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 basis-64 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-[14px] font-semibold text-[var(--text-primary)]">Business SEO Summary</h2>
            <AiLabel />
          </div>
          <p className="text-[12px] text-[var(--text-secondary)]">
            Written by AI from this project's audit, Search Console data and business context. Every point cites its evidence.
          </p>
        </div>
        <div className="ml-auto flex shrink-0 flex-col items-end gap-1">
          <Button size="sm" variant={generation ? 'outline' : 'default'} disabled={!gate.canRun || run.isPending} onClick={() => run.mutate()}>
            {generation ? <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" /> : <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />}
            {run.isPending ? 'Generating…' : generation ? 'Regenerate' : 'Generate summary'}
          </Button>
          {status.data && <UsageText status={status.data} />}
        </div>
      </header>
      <GateNote reason={gate.reason} />
      {run.isError && <p role="alert" className="text-[13px] text-[var(--critical)]">{errorMessage(run.error, 'The AI request failed.')}</p>}
      {run.isPending && <p role="status" className="text-[12px] text-[var(--text-secondary)]">Analysing the project evidence. This usually takes 10 to 40 seconds.</p>}

      {latest.isPending || status.isPending ? (
        <div role="status" aria-label="Loading AI summary" className="space-y-2"><Skeleton className="h-5 w-2/3" /><Skeleton className="h-20 w-full" /></div>
      ) : latest.isError ? (
        <InlineError message={errorMessage(latest.error, 'Could not load the stored summary.')} onRetry={() => void latest.refetch()} />
      ) : !generation ? (
        <p className="text-[13px] text-[var(--text-secondary)]">
          No AI summary has been generated for this project yet.{gate.canRun ? ' Generate one to get a plain-language reading of the evidence.' : ''}
        </p>
      ) : (
        <div className="space-y-4">
          <div className="space-y-2">
            <p className="text-[15px] font-semibold leading-6 text-[var(--text-primary)]">{withLabels(generation.output.headline, generation.sources)}</p>
            {generation.output.overview && <p className="text-[13px] leading-5 text-[var(--text-primary)]">{withLabels(generation.output.overview, generation.sources)}</p>}
            <EvidenceChips projectId={projectId} refs={generation.output.overview_refs} sources={generation.sources} />
          </div>
          <div className="space-y-1.5 rounded-[8px] bg-[var(--surface-subtle)] p-3">
            <p className="text-[12px] font-medium text-[var(--text-primary)]">Search visibility</p>
            <p className="text-[13px] leading-5 text-[var(--text-primary)]">{withLabels(generation.output.visibility.statement, generation.sources)}</p>
            <EvidenceChips projectId={projectId} refs={generation.output.visibility.evidence} sources={generation.sources} />
          </div>
          {generation.output.strengths.length > 0 && (
            <div className="space-y-1.5">
              <h3 className="text-[13px] font-semibold text-[var(--text-primary)]">Strengths</h3>
              <ul className="space-y-2">
                {generation.output.strengths.map((item, index) => (
                  <li key={index} className="space-y-1 text-[13px] text-[var(--text-primary)]">
                    <p>{withLabels(item.text, generation.sources)}</p>
                    <EvidenceChips projectId={projectId} refs={item.evidence} sources={generation.sources} />
                  </li>
                ))}
              </ul>
            </div>
          )}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-[13px] font-semibold text-[var(--text-primary)]">Priorities</h3>
              <Link to={projectPath(projectId, 'action-plan')} className="text-[12px] font-medium text-[var(--accent)] hover:underline">Open the Action Plan</Link>
            </div>
            {generation.output.priorities.length === 0 ? <p className="text-[13px] text-[var(--text-secondary)]">No priority was supported by the evidence.</p>
              : generation.output.priorities.map((item, index) => (
                <RecommendationCard key={index} item={item} sources={generation.sources} projectId={projectId} />
              ))}
          </div>
          {generation.output.missing_data.length > 0 && (
            <div className="space-y-1">
              <h3 className="text-[13px] font-semibold text-[var(--text-primary)]">What would sharpen this summary</h3>
              <ul className="list-disc space-y-0.5 pl-5 text-[13px] text-[var(--text-secondary)]">
                {generation.output.missing_data.map((item) => <li key={item}>{item}</li>)}
              </ul>
            </div>
          )}
          <Limitations items={generation.output.limitations} />
          <GenerationMeta generation={generation} />
        </div>
      )}
    </section>
  );
}
