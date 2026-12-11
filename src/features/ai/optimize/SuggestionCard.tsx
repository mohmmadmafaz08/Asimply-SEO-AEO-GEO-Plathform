import { useState } from 'react';
import { Check, Copy, Save, X } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/src/components/ui/button';
import { Textarea } from '@/src/components/ui/textarea';
import type { AiSource, AiSuggestion } from '@/src/lib/api/aiSchemas';
import { errorMessage } from '@/src/features/audit/useAudit';
import { RecommendationCard } from '../components/RecommendationCard';
import { useSaveSuggestion } from '../useAi';
import { LengthHint, SerpPreview } from './SerpPreview';

export const KIND_LABELS: Record<string, string> = {
  seo_title: 'SEO title', meta_description: 'Meta description', h1: 'Main heading (H1)', heading_outline: 'Heading structure',
  content_improvement: 'Content improvement', faq: 'FAQ section', internal_link: 'Internal links', cta: 'Call to action', content_brief: 'Content brief',
};

export async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success('Copied');
  } catch {
    toast.error('Copy is not available in this browser.');
  }
}

/** One optimizer suggestion: current vs proposed, editable, copyable and savable. Saving stores it; nothing is applied. */
export function SuggestionCard({ projectId, generationId, index, item, sources, canEdit, onDismiss }: {
  projectId: string; generationId: string; index: number; item: AiSuggestion; sources: AiSource[]; canEdit: boolean; onDismiss: () => void;
}) {
  const [proposed, setProposed] = useState(item.proposed);
  const [saved, setSaved] = useState(false);
  const save = useSaveSuggestion(projectId);
  const snippet = item.kind === 'seo_title' || item.kind === 'meta_description';
  const current = item.kind === 'seo_title' || item.kind === 'meta_description' || item.kind === 'h1' ? (item.current ?? 'Not set') : null;

  const comparison = (
    <div className="space-y-2">
      {current !== null && (
        <div>
          <dt className="text-[11px] font-medium uppercase tracking-wide text-[var(--text-muted)]">Current</dt>
          <dd className="mt-0.5 text-[13px] text-[var(--text-secondary)]">{current}</dd>
        </div>
      )}
      <div className="space-y-1">
        <dt className="text-[11px] font-medium uppercase tracking-wide text-[var(--text-muted)]"><label htmlFor={`proposed-${index}`}>Proposed (editable)</label></dt>
        <dd className="space-y-1">
          <Textarea id={`proposed-${index}`} value={proposed} onChange={(event) => setProposed(event.target.value)} maxLength={2000}
            rows={item.kind === 'seo_title' || item.kind === 'h1' ? 2 : 5} disabled={!canEdit || saved} />
          <LengthHint kind={item.kind} length={proposed.trim().length} />
        </dd>
      </div>
      {item.alternatives.length > 0 && !saved && (
        <div className="flex flex-wrap items-center gap-1.5 text-[12px]">
          <span className="text-[var(--text-secondary)]">Alternatives:</span>
          {item.alternatives.map((alternative) => (
            <button key={alternative} type="button" onClick={() => setProposed(alternative)} disabled={!canEdit}
              className="rounded-[5px] border border-[var(--border)] px-1.5 py-0.5 text-left text-[var(--text-primary)] hover:border-[var(--accent)]">{alternative}</button>
          ))}
        </div>
      )}
      {snippet && (
        <div className="grid gap-2 md:grid-cols-2">
          <SerpPreview label="Search result now (approximate)" url={item.page_url}
            title={item.kind === 'seo_title' ? item.current : null} description={item.kind === 'meta_description' ? item.current : null} />
          <SerpPreview label="With this change (approximate)" url={item.page_url}
            title={item.kind === 'seo_title' ? proposed : null} description={item.kind === 'meta_description' ? proposed : null} />
        </div>
      )}
      {item.assumptions.length > 0 && (
        <p className="text-[12px] text-[var(--text-secondary)]">Assumptions: {item.assumptions.join(' ')}</p>
      )}
    </div>
  );

  const actions = (
    <>
      <Button size="sm" variant="outline" onClick={() => void copyText(proposed.trim())}><Copy className="h-3.5 w-3.5" aria-hidden="true" />Copy</Button>
      {canEdit && (saved ? <span className="inline-flex items-center gap-1 text-[12px] text-[var(--success)]"><Check className="h-3.5 w-3.5" aria-hidden="true" />Saved to suggestions</span>
        : (
          <Button size="sm" disabled={save.isPending || proposed.trim().length === 0}
            onClick={() => save.mutate({ generationId, index, proposed: proposed.trim() !== item.proposed ? proposed.trim() : undefined },
              { onSuccess: () => setSaved(true) })}>
            <Save className="h-3.5 w-3.5" aria-hidden="true" />{save.isPending ? 'Saving…' : 'Save'}
          </Button>
        ))}
      {!saved && <Button size="sm" variant="ghost" onClick={onDismiss}><X className="h-3.5 w-3.5" aria-hidden="true" />Dismiss</Button>}
      {save.isError && <p role="alert" className="w-full text-[12px] text-[var(--critical)]">{errorMessage(save.error, 'Could not save the suggestion.')}</p>}
    </>
  );

  return (
    <div className="space-y-1.5">
      <p className="text-[12px] font-semibold text-[var(--text-primary)]">{KIND_LABELS[item.kind] ?? item.kind}</p>
      <RecommendationCard item={item} sources={sources} projectId={projectId} extra={comparison} actions={actions} />
    </div>
  );
}
