import { useState } from 'react';
import { Copy, ListPlus, Pencil, X } from 'lucide-react';
import { Button } from '@/src/components/ui/button';
import { Textarea } from '@/src/components/ui/textarea';
import type { SavedSuggestion } from '@/src/lib/api/aiSchemas';
import { formatDateTime } from '@/src/lib/utils';
import { errorMessage } from '@/src/features/audit/useAudit';
import { InlineError, InlineLoading } from '@/src/features/audit/components/states';
import { existingTaskId, TaskEntry } from '@/src/features/wordpress/TaskEntry';
import { useCreateTask, useDismissSuggestion, useSavedSuggestions, useTasks, useUpdateSuggestion } from '../useAi';
import { copyText, KIND_LABELS } from './SuggestionCard';

const ACTION_TEXT: Record<string, string> = {
  set_seo_title: 'Can become a WordPress task that sets the SEO title',
  set_meta_description: 'Can become a WordPress task that sets the meta description',
};

function SavedItem({ projectId, item, canEdit, taskId }: { projectId: string; item: SavedSuggestion; canEdit: boolean; taskId: string | null }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(item.proposed_value);
  const update = useUpdateSuggestion(projectId);
  const dismiss = useDismissSuggestion(projectId);
  const addTask = useCreateTask(projectId);
  const error = update.error ?? dismiss.error ?? addTask.error;
  return (
    <li className="space-y-2 py-4">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="font-medium text-primary">{KIND_LABELS[item.kind] ?? item.kind}{item.edited && <span className="font-normal text-secondary"> · edited</span>}</span>
        <span className="text-muted">Saved {formatDateTime(item.updated_at)}</span>
      </div>
      {item.page_display && <p className="break-all font-mono text-xs text-secondary">{item.page_display}</p>}
      {item.current_value !== null && <p className="text-xs text-secondary">Current: {item.current_value || 'Not set'}</p>}
      {editing ? (
        <div className="space-y-2">
          <label htmlFor={`saved-${item.id}`} className="sr-only">Edit the suggestion</label>
          <Textarea id={`saved-${item.id}`} value={value} maxLength={2000} onChange={(event) => setValue(event.target.value)} />
          <div className="flex gap-2">
            <Button size="sm" disabled={update.isPending || !value.trim()} onClick={() => update.mutate({ id: item.id, proposed: value }, { onSuccess: () => setEditing(false) })}>Save changes</Button>
            <Button size="sm" variant="ghost" onClick={() => { setEditing(false); setValue(item.proposed_value); }}>Cancel</Button>
          </div>
        </div>
      ) : <p className="whitespace-pre-line text-sm text-primary">{item.proposed_value}</p>}
      {item.action_type && (
        <p className="text-xs text-muted">{ACTION_TEXT[item.action_type] ?? item.action_type}. Asimply does not change your website until an owner or admin approves the value in that task.</p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" onClick={() => void copyText(item.proposed_value)}><Copy className="h-3.5 w-3.5" aria-hidden="true" />Copy</Button>
        {canEdit && !editing && <Button size="sm" variant="ghost" onClick={() => setEditing(true)}><Pencil className="h-3.5 w-3.5" aria-hidden="true" />Edit</Button>}
        {item.action_type && <TaskEntry projectId={projectId} from={{ type: 'suggestion', id: item.id }} existingId={taskId} canEdit={canEdit} />}
        {canEdit && !item.action_type && (
          <Button size="sm" variant="outline" disabled={addTask.isPending || addTask.isSuccess} onClick={() => addTask.mutate({ type: 'suggestion', id: item.id })}>
            <ListPlus className="h-3.5 w-3.5" aria-hidden="true" />{addTask.isSuccess ? (addTask.data.created ? 'Added to Action Plan' : 'Already in Action Plan') : 'Add to Action Plan'}
          </Button>
        )}
        {canEdit && <Button size="sm" variant="ghost" disabled={dismiss.isPending} onClick={() => dismiss.mutate(item.id)}><X className="h-3.5 w-3.5" aria-hidden="true" />Dismiss</Button>}
      </div>
      {error && <p role="alert" className="text-xs text-critical">{errorMessage(error, 'The change could not be saved.')}</p>}
    </li>
  );
}

export function SavedSuggestions({ projectId, pageKey = null, canEdit, empty }: { projectId: string; pageKey?: string | null; canEdit: boolean; empty: string }) {
  const result = useSavedSuggestions(projectId, pageKey);
  const tasks = useTasks(projectId);
  if (result.isPending) return <InlineLoading label="Loading saved suggestions" />;
  if (result.isError) return <InlineError message={errorMessage(result.error, 'Could not load saved suggestions.')} onRetry={() => void result.refetch()} />;
  if (result.data.length === 0) return <p className="text-sm text-secondary">{empty}</p>;
  return <ul className="divide-y divide-line border-y border-line">{result.data.map((item) => (
    <SavedItem key={item.id} projectId={projectId} item={item} canEdit={canEdit} taskId={item.action_type ? existingTaskId(tasks.data, 'suggestion', item.id) : null} />
  ))}</ul>;
}
