import { useState } from 'react';
import { Link } from 'react-router-dom';
import { StatusText } from '@/src/components/shared/Dot';
import { Button } from '@/src/components/ui/button';
import { Textarea } from '@/src/components/ui/textarea';
import type { CompetitorOpportunity } from '@/src/lib/api/competitorSchemas';
import { errorMessage } from '@/src/features/audit/useAudit';
import { PageUrl } from '@/src/features/audit/components/primitives';
import { projectPath } from '@/src/features/workspace/sections';
import { PriorityPill } from '@/src/features/seo/components/primitives';
import { BASIS_LABELS, EFFORT_LABELS, GROUP_LABELS } from '../format';
import { useCreateCompetitorTask, useSaveOpportunity } from '../useCompetitors';
import type { CompetitorView } from '../view';
import { Quotes } from './Quotes';

const ACTION_LABELS = { set_seo_title: 'Add as SEO title task', set_meta_description: 'Add as meta description task' } as const;

function Editor({ item, pending, onSave, onCancel }: { item: CompetitorOpportunity; pending: boolean; onSave: (action: string, note: string) => void; onCancel: () => void }) {
  const [action, setAction] = useState(item.action_override ?? item.action);
  const [note, setNote] = useState(item.note ?? '');
  return (
    <div className="space-y-2">
      <label className="block space-y-1"><span className="text-xs text-secondary">Action</span>
        <Textarea value={action} onChange={(event) => setAction(event.target.value)} maxLength={2000} rows={3} /></label>
      <label className="block space-y-1"><span className="text-xs text-secondary">Note (optional)</span>
        <Textarea value={note} onChange={(event) => setNote(event.target.value)} maxLength={500} rows={2} /></label>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" loading={pending} disabled={action.trim().length === 0} onClick={() => onSave(action, note)}>Save</Button>
        <Button size="sm" variant="ghost" onClick={onCancel}>Cancel</Button>
      </div>
    </div>
  );
}

/** One rule-based opportunity: the evidence from both sides, why it matters, what to do and the team's decision. */
export function OpportunityCard({ view, item }: { view: CompetitorView; item: CompetitorOpportunity }) {
  const save = useSaveOpportunity(view.projectId);
  const task = useCreateCompetitorTask(view.projectId);
  const [editing, setEditing] = useState(false);
  const error = save.error ?? task.error;
  // The server stores the whole decision each time, so dismissing and restoring send the saved edit and note along.
  const decide = (status: 'open' | 'dismissed', actionText = item.action_override ?? undefined, note = item.note ?? undefined) =>
    save.mutate({ key: item.key, status, actionText, note }, { onSuccess: () => setEditing(false) });
  return (
    <li id={item.key} className="scroll-mt-20 space-y-3 rounded-lg border border-line px-4 py-4 text-sm">
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
          <PriorityPill priority={item.priority} /><span>{GROUP_LABELS[item.group]}</span><span>{BASIS_LABELS[item.basis]}</span><span>{EFFORT_LABELS[item.effort]}</span>
          {item.status === 'task_created' && <StatusText tone="accent">In the Action Plan</StatusText>}
          {item.status === 'dismissed' && <StatusText tone="neutral">Dismissed</StatusText>}
          {!item.detected && <StatusText tone="neutral">No longer detected</StatusText>}
        </div>
        <h3 className="text-base font-semibold text-primary">{item.title}</h3>
        <p className="text-secondary">{item.opportunity}</p>
      </div>
      {editing ? <Editor item={item} pending={save.isPending} onCancel={() => setEditing(false)}
        onSave={(action, note) => decide('open', action.trim() === item.action ? undefined : action, note)} /> : (
        <p className="text-primary"><span className="text-secondary">What to do: </span>{item.action_override ?? item.action}{item.action_override && <span className="text-xs text-muted"> (edited)</span>}</p>
      )}
      {item.note && !editing && <p className="text-xs text-secondary">Note: {item.note}</p>}
      <details>
        <summary className="w-fit text-xs font-medium text-accent hover:underline">Evidence and reasoning<span className="sr-only"> for {item.title}</span></summary>
        <div className="mt-3 space-y-4">
          {item.evidence.length > 0 && <div className="space-y-1.5"><h4 className="text-xs font-medium text-secondary">On competitor pages</h4><Quotes items={item.evidence} label="Competitor evidence" /></div>}
          {item.own_evidence.length > 0 && <div className="space-y-1.5"><h4 className="text-xs font-medium text-secondary">On your website</h4><Quotes items={item.own_evidence} label="Evidence from your website" showDomain={false} /></div>}
          <dl className="grid gap-x-4 gap-y-1.5 text-sm sm:grid-cols-[auto_minmax(0,1fr)]">
            {item.project_page && <><dt className="text-xs leading-5 text-muted">Your page</dt><dd className="min-w-0"><PageUrl url={item.project_page} /></dd></>}
            <dt className="text-xs leading-5 text-muted">Relevance to you</dt><dd className="text-secondary">{item.relevance_reason}</dd>
            <dt className="text-xs leading-5 text-muted">Why this priority</dt><dd className="text-secondary">{item.priority_rationale}</dd>
            <dt className="text-xs leading-5 text-muted">How to verify</dt><dd className="text-secondary">{item.verification}</dd>
            <dt className="text-xs leading-5 text-muted">Limits</dt><dd className="text-secondary">{item.limitations}</dd>
          </dl>
        </div>
      </details>
      {view.canEdit && !editing && (
        <div className="flex flex-wrap items-center gap-2">
          {item.status === 'task_created' ? (
            <Button asChild size="sm" variant="outline"><Link to={`${projectPath(view.projectId, 'action-plan')}${item.task_id ? `?task=${item.task_id}` : ''}`}>Open in the Action Plan</Link></Button>
          ) : item.status === 'dismissed' ? <Button size="sm" variant="outline" loading={save.isPending} onClick={() => decide('open')}>Restore</Button>
            : item.detected && (
              <>
                <Button size="sm" variant="outline" loading={task.isPending} onClick={() => task.mutate({ key: item.key })}>Add to Action Plan</Button>
                {item.action_types.map((type) => <Button key={type} size="sm" variant="ghost" disabled={task.isPending} onClick={() => task.mutate({ key: item.key, actionType: type })}>{ACTION_LABELS[type]}</Button>)}
                <Button size="sm" variant="ghost" onClick={() => setEditing(true)}>Edit</Button>
                <Button size="sm" variant="ghost" disabled={save.isPending} onClick={() => decide('dismissed')}>Dismiss</Button>
              </>
            )}
        </div>
      )}
      {error && <p role="alert" className="text-sm text-critical">{errorMessage(error, 'The change could not be saved.')}</p>}
    </li>
  );
}
