import type { ReactNode } from 'react';
import { Copy, RefreshCw, Save, Sparkles } from 'lucide-react';
import { Button } from '@/src/components/ui/button';
import type { AiBrief, AiGeneration, AiSource } from '@/src/lib/api/aiSchemas';
import { errorMessage } from '@/src/features/audit/useAudit';
import { InlineError, InlineLoading } from '@/src/features/audit/components/states';
import { MeasuredLabel } from '@/src/features/seo/components/primitives';
import { aiGate } from './links';
import { useAiStatus, useGenerate, useLatestGeneration, useSaveBrief } from './useAi';
import { AiLabel, GateNote, GenerationMeta, Limitations, UsageText } from './components/AiMeta';
import { EvidenceChips, withLabels } from './components/Evidence';
import { copyText } from './optimize/SuggestionCard';

type Strategy = AiGeneration<'strategy'>;
const INTENT_LABELS: Record<string, string> = { informational: 'Informational', commercial: 'Commercial', transactional: 'Transactional',
  navigational: 'Navigational', local: 'Local' };

function KeywordTable({ title, label, rows, sources, projectId }: { title: string; label: ReactNode; rows: Strategy['output']['keywords'];
  sources: AiSource[]; projectId: string }) {
  return (
    <section className="space-y-2" aria-label={title}>
      <div className="flex flex-wrap items-center gap-2"><h3 className="text-[13px] font-semibold text-[var(--text-primary)]">{title}</h3>{label}</div>
      {rows.length === 0 ? <p className="text-[13px] text-[var(--text-secondary)]">None.</p> : (
        <div className="overflow-x-auto rounded-[8px] border border-[var(--border)]">
          <table className="w-full min-w-[640px] text-left text-[13px]">
            <thead className="bg-[var(--surface-subtle)] text-[12px] text-[var(--text-secondary)]">
              <tr><th scope="col" className="px-3 py-2 font-medium">Keyword</th><th scope="col" className="px-3 py-2 font-medium">Intent</th>
                <th scope="col" className="px-3 py-2 font-medium">Service</th><th scope="col" className="px-3 py-2 font-medium">Best page</th>
                <th scope="col" className="px-3 py-2 font-medium">Why</th></tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {rows.map((row) => (
                <tr key={row.phrase} className="align-top">
                  <td className="px-3 py-2 font-medium text-[var(--text-primary)]">{row.phrase}</td>
                  <td className="px-3 py-2 text-[var(--text-secondary)]">{INTENT_LABELS[row.intent] ?? row.intent}</td>
                  <td className="px-3 py-2 text-[var(--text-secondary)]">{row.service}</td>
                  <td className="break-all px-3 py-2 text-[12px] text-[var(--text-secondary)]">{withLabels(row.target_page, sources) || '—'}</td>
                  <td className="space-y-1 px-3 py-2 text-[var(--text-primary)]">
                    <p>{withLabels(row.rationale, sources)}</p>
                    <EvidenceChips projectId={projectId} refs={row.evidence} sources={sources} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function briefText(brief: AiBrief): string {
  return [`Title: ${brief.title}`, `Target keyword: ${brief.target_keyword} (${brief.intent})`, `Audience: ${brief.audience}`, '', 'Outline:',
    ...brief.outline, '', 'Questions to answer:', ...brief.questions.map((q) => `- ${q}`), '', 'Internal links:',
    ...brief.internal_links.map((link) => `- ${link}`), '', `Call to action: ${brief.cta}`].join('\n');
}

function BriefCard({ brief, index, generation, projectId, canEdit }: { brief: AiBrief; index: number; generation: Strategy; projectId: string; canEdit: boolean }) {
  const save = useSaveBrief(projectId);
  const sources = generation.sources;
  return (
    <article className="space-y-2.5 rounded-[8px] border border-[var(--border)] p-3.5">
      <header className="space-y-0.5">
        <h4 className="text-[14px] font-semibold text-[var(--text-primary)]">{brief.title}</h4>
        <p className="text-[12px] text-[var(--text-secondary)]">Target keyword: {brief.target_keyword} · {INTENT_LABELS[brief.intent]} intent · {brief.audience}</p>
      </header>
      <p className="text-[13px] text-[var(--text-primary)]"><span className="font-medium">Why it matters: </span>{withLabels(brief.why_it_matters, sources)}</p>
      <div className="grid gap-3 md:grid-cols-2">
        <div><p className="text-[12px] font-medium text-[var(--text-primary)]">Outline</p>
          <ul className="mt-1 space-y-0.5 text-[13px] text-[var(--text-primary)]">{brief.outline.map((line) => <li key={line}>{line}</li>)}</ul></div>
        <div><p className="text-[12px] font-medium text-[var(--text-primary)]">Questions to answer</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-5 text-[13px] text-[var(--text-primary)]">{brief.questions.map((line) => <li key={line}>{line}</li>)}</ul></div>
      </div>
      {brief.internal_links.length > 0 && (
        <p className="text-[12px] text-[var(--text-secondary)]">Internal links: {brief.internal_links.map((link) => withLabels(link, sources)).join(' · ')}</p>
      )}
      <p className="text-[13px] text-[var(--text-primary)]"><span className="font-medium">Call to action: </span>{brief.cta}</p>
      <p className="text-[12px] text-[var(--text-secondary)]"><span className="font-medium">How to verify: </span>{withLabels(brief.how_to_verify, sources)}</p>
      <EvidenceChips projectId={projectId} refs={brief.evidence} sources={sources} />
      <div className="flex flex-wrap gap-2 border-t border-[var(--border)] pt-3">
        <Button size="sm" variant="outline" onClick={() => void copyText(briefText(brief))}><Copy className="h-3.5 w-3.5" aria-hidden="true" />Copy brief</Button>
        {canEdit && (
          <Button size="sm" disabled={save.isPending || save.isSuccess} onClick={() => save.mutate({ generationId: generation.id, index })}>
            <Save className="h-3.5 w-3.5" aria-hidden="true" />{save.isSuccess ? 'Saved (see Action Plan)' : save.isPending ? 'Saving…' : 'Save brief'}
          </Button>
        )}
        {save.isError && <p role="alert" className="w-full text-[12px] text-[var(--critical)]">{errorMessage(save.error, 'Could not save the brief.')}</p>}
      </div>
    </article>
  );
}

/** AI Keyword and Content Strategy. Measured queries and AI-suggested keywords are always shown apart. */
export function StrategyPanel({ projectId, canEdit }: { projectId: string; canEdit: boolean }) {
  const status = useAiStatus(projectId);
  const latest = useLatestGeneration(projectId, 'strategy');
  const run = useGenerate(projectId, 'strategy');
  const gate = aiGate(status.data);
  const generation = run.data?.generation ?? latest.data ?? null;
  const measured = generation?.output.keywords.filter((row) => row.source === 'measured') ?? [];
  const suggested = generation?.output.keywords.filter((row) => row.source === 'ai_suggested') ?? [];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 basis-64 space-y-1">
          <div className="flex items-center gap-2"><h2 className="text-[14px] font-semibold text-[var(--text-primary)]">Keyword and content strategy</h2><AiLabel /></div>
          <p className="text-[12px] text-[var(--text-secondary)]">Keywords mapped to your services and pages, topic clusters and content briefs. AI-suggested keywords are not measured: Asimply has no search volume or difficulty data.</p>
        </div>
        <div className="ml-auto flex shrink-0 flex-col items-end gap-1">
          <Button size="sm" variant={generation ? 'outline' : 'default'} disabled={!gate.canRun || run.isPending} onClick={() => run.mutate()}>
            {generation ? <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" /> : <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />}
            {run.isPending ? 'Generating…' : generation ? 'Regenerate' : 'Build strategy'}
          </Button>
          {status.data && <UsageText status={status.data} />}
        </div>
      </div>
      <GateNote reason={gate.reason} />
      {run.isError && <p role="alert" className="text-[13px] text-[var(--critical)]">{errorMessage(run.error, 'The AI request failed.')}</p>}
      {latest.isPending ? <InlineLoading label="Loading the stored strategy" />
        : latest.isError ? <InlineError message={errorMessage(latest.error, 'Could not load the stored strategy.')} onRetry={() => void latest.refetch()} />
        : !generation ? <p className="text-[13px] text-[var(--text-secondary)]">No AI strategy has been generated for this project yet.</p>
        : (
          <div className="space-y-5">
            <KeywordTable title="Keywords people already search for" label={<MeasuredLabel>Measured · Search Console queries</MeasuredLabel>}
              rows={measured} sources={generation.sources} projectId={projectId} />
            <KeywordTable title="AI-suggested keywords" label={<AiLabel>AI-suggested · not measured</AiLabel>} rows={suggested}
              sources={generation.sources} projectId={projectId} />
            {generation.output.clusters.length > 0 && (
              <section className="space-y-2" aria-label="Topic clusters">
                <h3 className="text-[13px] font-semibold text-[var(--text-primary)]">Topic clusters</h3>
                <ul className="grid gap-2 md:grid-cols-2">
                  {generation.output.clusters.map((cluster) => (
                    <li key={cluster.name} className="space-y-1 rounded-[8px] border border-[var(--border)] p-3 text-[13px]">
                      <p className="font-medium text-[var(--text-primary)]">{cluster.name}</p>
                      <p className="text-[12px] text-[var(--text-secondary)]">{cluster.keywords.join(' · ')}</p>
                      <p className="text-[var(--text-primary)]">{withLabels(cluster.rationale, generation.sources)}</p>
                      {cluster.target_page && <p className="break-all text-[12px] text-[var(--text-secondary)]">Page: {withLabels(cluster.target_page, generation.sources)}</p>}
                    </li>
                  ))}
                </ul>
              </section>
            )}
            <section className="space-y-2" aria-label="Content briefs">
              <h3 className="text-[13px] font-semibold text-[var(--text-primary)]">Content briefs</h3>
              {generation.output.briefs.length === 0 ? <p className="text-[13px] text-[var(--text-secondary)]">No brief was supported by the evidence.</p>
                : generation.output.briefs.map((brief, index) => (
                  <BriefCard key={brief.title} brief={brief} index={index} generation={generation} projectId={projectId} canEdit={canEdit} />
                ))}
            </section>
            <Limitations items={generation.output.limitations} />
            <GenerationMeta generation={generation} />
          </div>
        )}
    </div>
  );
}
