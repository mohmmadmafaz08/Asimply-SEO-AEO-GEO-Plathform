import type { ReactNode } from 'react';
import { Copy, Save } from 'lucide-react';
import { Section } from '@/src/components/shared/Section';
import { Button } from '@/src/components/ui/button';
import type { AiBrief, AiGeneration, AiSource } from '@/src/lib/api/aiSchemas';
import { errorMessage } from '@/src/features/audit/useAudit';
import { MeasuredLabel } from '@/src/features/seo/components/primitives';
import { useSaveBrief } from './useAi';
import { AiResultBody, GenerateButton, useAiResult } from './components/AiGeneration';
import { AiLabel } from './components/AiMeta';
import { EvidenceChips, withLabels } from './components/Evidence';
import { AI_LIST_CLASS, Fact } from './components/RecommendationCard';
import { copyText } from './optimize/SuggestionCard';

type StrategyResult = AiGeneration<'strategy'>;
const INTENT_LABELS: Record<string, string> = { informational: 'Informational', commercial: 'Commercial', transactional: 'Transactional',
  navigational: 'Navigational', local: 'Local' };

function KeywordTable({ title, label, rows, sources, projectId }: { title: string; label: ReactNode; rows: StrategyResult['output']['keywords'];
  sources: AiSource[]; projectId: string }) {
  return (
    <section className="space-y-2" aria-label={title}>
      <div className="flex flex-wrap items-center gap-2"><h3 className="text-sm font-semibold text-primary">{title}</h3>{label}</div>
      {rows.length === 0 ? <p className="text-sm text-secondary">None.</p> : (
        <div className="overflow-x-auto rounded-lg border border-line">
          <table className="w-full min-w-[640px] text-left text-sm">
            <thead className="bg-subtle text-xs text-secondary">
              <tr><th scope="col" className="px-3 py-2 font-medium">Keyword</th><th scope="col" className="px-3 py-2 font-medium">Intent</th>
                <th scope="col" className="px-3 py-2 font-medium">Service</th><th scope="col" className="px-3 py-2 font-medium">Best page</th>
                <th scope="col" className="px-3 py-2 font-medium">Why</th></tr>
            </thead>
            <tbody className="divide-y divide-line">
              {rows.map((row) => (
                <tr key={row.phrase} className="align-top">
                  <td className="px-3 py-2 font-medium text-primary">{row.phrase}</td>
                  <td className="px-3 py-2 text-secondary">{INTENT_LABELS[row.intent] ?? row.intent}</td>
                  <td className="px-3 py-2 text-secondary">{row.service}</td>
                  <td className="break-all px-3 py-2 text-xs text-secondary">{withLabels(row.target_page, sources) || '—'}</td>
                  <td className="space-y-1 px-3 py-2 text-primary">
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

export function BriefCard({ brief, index, generation, projectId, canEdit }: { brief: AiBrief; index: number; generation: Pick<AiGeneration, 'id' | 'sources'>;
  projectId: string; canEdit: boolean }) {
  const save = useSaveBrief(projectId);
  const sources = generation.sources;
  return (
    <article className="space-y-3 py-4">
      <header>
        <h4 className="text-base font-semibold text-primary">{brief.title}</h4>
        <p className="text-xs text-secondary">Target keyword: {brief.target_keyword} · {INTENT_LABELS[brief.intent]} intent · {brief.audience}</p>
      </header>
      <dl className="space-y-2">
        <Fact label="Why it matters">{withLabels(brief.why_it_matters, sources)}</Fact>
        <Fact label="Outline"><ul className="space-y-0.5">{brief.outline.map((line) => <li key={line}>{line}</li>)}</ul></Fact>
        <Fact label="Questions to answer"><ul className="space-y-0.5">{brief.questions.map((line) => <li key={line}>{line}</li>)}</ul></Fact>
        {brief.internal_links.length > 0 && <Fact label="Internal links">{brief.internal_links.map((link) => withLabels(link, sources)).join(' · ')}</Fact>}
        <Fact label="Call to action">{brief.cta}</Fact>
        <Fact label="How to verify">{withLabels(brief.how_to_verify, sources)}</Fact>
      </dl>
      <EvidenceChips projectId={projectId} refs={brief.evidence} sources={sources} />
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="outline" onClick={() => void copyText(briefText(brief))}><Copy className="h-3.5 w-3.5" aria-hidden="true" />Copy brief</Button>
        {canEdit && (
          <Button size="sm" disabled={save.isPending || save.isSuccess} onClick={() => save.mutate({ generationId: generation.id, index })}>
            <Save className="h-3.5 w-3.5" aria-hidden="true" />{save.isSuccess ? 'Saved (see Action Plan)' : save.isPending ? 'Saving…' : 'Save brief'}
          </Button>
        )}
        {save.isError && <p role="alert" className="w-full text-xs text-critical">{errorMessage(save.error, 'Could not save the brief.')}</p>}
      </div>
    </article>
  );
}

function Strategy({ generation, projectId, canEdit }: { generation: StrategyResult; projectId: string; canEdit: boolean }) {
  const { output, sources } = generation;
  const rows = (source: 'measured' | 'ai_suggested') => output.keywords.filter((row) => row.source === source);
  return (
    <div className="space-y-8">
      <KeywordTable title="Keywords people already search for" label={<MeasuredLabel>Measured · Search Console queries</MeasuredLabel>}
        rows={rows('measured')} sources={sources} projectId={projectId} />
      <KeywordTable title="AI-suggested keywords" label={<AiLabel>AI-suggested · not measured</AiLabel>} rows={rows('ai_suggested')}
        sources={sources} projectId={projectId} />
      {output.clusters.length > 0 && (
        <section className="space-y-2" aria-label="Topic clusters">
          <h3 className="text-sm font-semibold text-primary">Topic clusters</h3>
          <ul className={AI_LIST_CLASS}>
            {output.clusters.map((cluster) => (
              <li key={cluster.name} className="grid gap-x-6 gap-y-1 py-3 text-sm md:grid-cols-[220px_minmax(0,1fr)]">
                <p className="font-medium text-primary">{cluster.name}</p>
                <div className="space-y-1">
                  <p className="text-primary">{withLabels(cluster.rationale, sources)}</p>
                  <p className="text-xs text-secondary">{cluster.keywords.join(' · ')}</p>
                  {cluster.target_page && <p className="break-all text-xs text-muted">Page: {withLabels(cluster.target_page, sources)}</p>}
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
      <section className="space-y-2" aria-label="Content briefs">
        <h3 className="text-sm font-semibold text-primary">Content briefs</h3>
        {output.briefs.length === 0 ? <p className="text-sm text-secondary">No brief was supported by the evidence.</p> : (
          <div className={AI_LIST_CLASS}>
            {output.briefs.map((brief, index) => (
              <BriefCard key={brief.title} brief={brief} index={index} generation={generation} projectId={projectId} canEdit={canEdit} />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

/** AI Keyword and Content Strategy. Measured queries and AI-suggested keywords are always shown apart. */
export function StrategyPanel({ projectId, canEdit }: { projectId: string; canEdit: boolean }) {
  const result = useAiResult(projectId, 'strategy');
  return (
    <Section title="Keyword and content strategy" meta={<AiLabel />}
      description="Keywords mapped to your services and pages, topic clusters and content briefs. AI-suggested keywords are not measured: Asimply has no search volume or difficulty data."
      actions={<GenerateButton result={result} idleLabel="Build strategy" />}>
      <AiResultBody result={result} pendingText="Mapping keywords to your services and pages. This usually takes 10 to 40 seconds."
        loadingLabel="Loading the stored strategy" loadError="Could not load the stored strategy."
        empty="No AI strategy has been generated for this project yet.">
        {(generation) => <Strategy generation={generation} projectId={projectId} canEdit={canEdit} />}
      </AiResultBody>
    </Section>
  );
}
