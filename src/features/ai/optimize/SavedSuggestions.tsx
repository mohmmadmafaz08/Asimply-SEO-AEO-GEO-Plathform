import { useState } from 'react';
import { Copy, ListPlus, Pencil, X } from 'lucide-react';
import { Button } from '@/src/components/ui/button';
import { Textarea } from '@/src/components/ui/textarea';
import type { SavedSuggestion } from '@/src/lib/api/aiSchemas';
import { formatDateTime } from '@/src/lib/utils';
import { errorMessage } from '@/src/features/audit/useAudit';
import { InlineError, InlineLoading } from '@/src/features/audit/components/states';
import { useCreateTask, useDismissSuggestion, useSavedSuggestions, useUpdateSuggestion } from '../useAi';
import { copyText, KIND_LABELS } from './SuggestionCard';

const ACTION_TEXT: Record<string, string> = {
  set_seo_title: 'Stored as a "set SEO title" change',
  set_meta_description: 'Stored as a "set meta description" change',
};

function SavedItem({ projectId, item, canEdit }: { projectId: string; item: SavedSuggestion; canEdit: boolean }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(item.proposed_value);
  const update = useUpdateSuggestion(projectId);
  const dismiss = useDismissSuggestion(projectId);
  const addTask = useCreateTask(projectId);
  const error = update.error ?? dismiss.error ?? addTask.error;
  return (
    <li className="space-y-2 rounded-[8px] border border-[var(--border)] p-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
        <span className="font-semibold text-[var(--text-primary)]">{KIND_LABELS[item.kind] ?? item.kind}{item.edited && <span className="font-normal text-[var(--text-secondary)]"> · edited</span>}</span>
        <span className="text-[var(--text-secondary)]">Saved {formatDateTime(item.updated_at)}</span>
      </div>
      {item.page_display && <p className="break-all font-mono text-[11px] text-[var(--text-secondary)]">{item.page_display}</p>}
      {item.current_value !== null && <p className="text-[12px] text-[var(--text-secondary)]">Current: {item.current_value || 'Not set'}</p>}
      {editing ? (
        <div className="space-y-2">
          <label htmlFor={`saved-${item.id}`} className="sr-only">Edit the suggestion</label>
          <Textarea id={`saved-${item.id}`} value={value} maxLength={2000} onChange={(event) => setValue(event.target.value)} />
          <div className="flex gap-2">
            <Button size="sm" disabled={update.isPending || !value.trim()} onClick={() => update.mutate({ id: item.id, proposed: value }, { onSuccess: () => setEditing(false) })}>Save changes</Button>
            <Button size="sm" variant="ghost" onClick={() => { setEditing(false); setValue(item.proposed_value); }}>Cancel</Button>
          </div>
        </div>
      ) : <p className="whitespace-pre-line text-[13px] text-[var(--text-primary)]">{item.proposed_value}</p>}
      {item.action_type && (
        <p className="text-[11px] text-[var(--text-muted)]">{ACTION_TEXT[item.action_type] ?? item.action_type} for a future integration. Asimply does not change your website; apply it yourself.</p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" onClick={() => void copyText(item.proposed_value)}><Copy className="h-3.5 w-3.5" aria-hidden="true" />Copy</Button>
        {canEdit && !editing && <Button size="sm" variant="ghost" onClick={() => setEditing(true)}><Pencil className="h-3.5 w-3.5" aria-hidden="true" />Edit</Button>}
        {canEdit && (
          <Button size="sm" variant="outline" disabled={addTask.isPending || addTask.isSuccess} onClick={() => addTask.mutate({ type: 'suggestion', id: item.id })}>
            <ListPlus className="h-3.5 w-3.5" aria-hidden="true" />{addTask.isSuccess ? (addTask.data.created ? 'Added to Action Plan' : 'Already in Action Plan') : 'Add to Action Plan'}
          </Button>
        )}
        {canEdit && <Button size="sm" variant="ghost" disabled={dismiss.isPending} onClick={() => dismiss.mutate(item.id)}><X className="h-3.5 w-3.5" aria-hidden="true" />Dismiss</Button>}
      </div>
      {error && <p role="alert" className="text-[12px] text-[var(--critical)]">{errorMessage(error, 'The change could not be saved.')}</p>}
    </li>
  );
}

export function SavedSuggestions({ projectId, pageKey = null, canEdit, empty }: { projectId: string; pageKey?: string | null; canEdit: boolean; empty: string }) {
  const result = useSavedSuggestions(projectId, pageKey);
  if (result.isPending) return <InlineLoading label="Loading saved suggestions" />;
  if (result.isError) return <InlineError message={errorMessage(result.error, 'Could not load saved suggestions.')} onRetry={() => void result.refetch()} />;
  if (result.data.length === 0) return <p className="text-[13px] text-[var(--text-secondary)]">{empty}</p>;
  return <ul className="space-y-2">{result.data.map((item) => <SavedItem key={item.id} projectId={projectId} item={item} canEdit={canEdit} />)}</ul>;
}
