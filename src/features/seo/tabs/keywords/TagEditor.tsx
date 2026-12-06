import { type FormEvent, useState } from 'react';
import { Button } from '@/src/components/ui/button';
import { Input } from '@/src/components/ui/input';
import { parseTags } from '@/src/lib/api/seoKeywords';
import { errorMessage } from '@/src/features/audit/useAudit';
import { useUpdateKeywordTags } from '../../useSeo';

export function TagEditor({ projectId, id, keyword, tags, canEdit }: { projectId: string; id: string; keyword: string; tags: string[]; canEdit: boolean }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(tags.join(', '));
  const [problem, setProblem] = useState<string | null>(null);
  const update = useUpdateKeywordTags(projectId);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const parsed = parseTags(text);
    setProblem(parsed.error);
    if (!parsed.error) update.mutate({ id, tags: parsed.tags }, { onSuccess: () => setEditing(false) });
  };
  if (!editing) {
    return (
      <div className="flex flex-wrap items-center gap-1">
        {tags.length === 0 && <span className="text-[12px] text-[var(--text-muted)]">No tags</span>}
        {tags.map((tag) => <span key={tag} className="rounded-[4px] border border-[var(--border)] px-1.5 py-0.5 text-[11px] text-[var(--text-secondary)]">{tag}</span>)}
        {canEdit && (
          <Button size="sm" variant="ghost" className="h-6 px-1.5 text-[11px]" aria-label={`Edit tags for ${keyword}`}
            onClick={() => { setText(tags.join(', ')); setProblem(null); setEditing(true); }}>Edit tags</Button>
        )}
      </div>
    );
  }
  return (
    <form onSubmit={submit} className="flex flex-col gap-1">
      <div className="flex items-center gap-1.5">
        <Input value={text} onChange={(event) => setText(event.target.value)} aria-label={`Tags for ${keyword}, separated by commas`}
          placeholder="pricing, priority" className="h-7 text-[12px]" autoFocus />
        <Button size="sm" type="submit" className="h-7" disabled={update.isPending}>Save</Button>
        <Button size="sm" type="button" variant="ghost" className="h-7" onClick={() => setEditing(false)}>Cancel</Button>
      </div>
      {(problem || update.error) && <p role="alert" className="text-[11px] text-[var(--critical)]">{problem ?? errorMessage(update.error, 'Could not save the tags.')}</p>}
    </form>
  );
}
