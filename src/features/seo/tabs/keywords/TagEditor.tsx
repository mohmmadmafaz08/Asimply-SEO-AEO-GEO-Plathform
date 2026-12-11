import { type FormEvent, useState } from 'react';
import { Badge } from '@/src/components/ui/badge';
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
        {tags.length === 0 && <span className="text-xs text-muted">No tags</span>}
        {tags.map((tag) => <Badge key={tag}>{tag}</Badge>)}
        {canEdit && (
          <Button size="sm" variant="ghost" aria-label={`Edit tags for ${keyword}`}
            onClick={() => { setText(tags.join(', ')); setProblem(null); setEditing(true); }}>Edit tags</Button>
        )}
      </div>
    );
  }
  return (
    <form onSubmit={submit} className="flex flex-col gap-1">
      <div className="flex items-center gap-1.5">
        <Input value={text} onChange={(event) => setText(event.target.value)} aria-label={`Tags for ${keyword}, separated by commas`}
          placeholder="pricing, priority" className="max-w-xs" autoFocus />
        <Button type="submit" variant="outline" loading={update.isPending}>Save</Button>
        <Button type="button" variant="ghost" onClick={() => setEditing(false)}>Cancel</Button>
      </div>
      {(problem || update.error) && <p role="alert" className="text-xs text-critical">{problem ?? errorMessage(update.error, 'Could not save the tags.')}</p>}
    </form>
  );
}
