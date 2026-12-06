import { Bookmark, BookmarkCheck } from 'lucide-react';
import { Button } from '@/src/components/ui/button';
import { errorMessage } from '@/src/features/audit/useAudit';
import { useRemoveKeyword, useSaveKeyword } from '../useSeo';
import type { SeoView } from '../view';

type Props = { view: SeoView; keyword: string; source: 'search_console' | 'content'; savedId: string | null };

/** Save or remove a keyword. Editors only; the database enforces the same rule (RLS), the button only hides it. */
export function SaveKeywordButton({ view, keyword, source, savedId }: Props) {
  const save = useSaveKeyword(view.projectId, view.organizationId);
  const remove = useRemoveKeyword(view.projectId);
  if (!view.canEdit) return savedId ? <span className="text-[12px] text-[var(--text-secondary)]">Saved</span> : null;
  const pending = save.isPending || remove.isPending;
  const error = save.error ?? remove.error;
  return (
    <span className="inline-flex flex-col items-start gap-0.5">
      <Button size="sm" variant="ghost" className="h-7 px-2 text-[12px]" disabled={pending} aria-pressed={savedId !== null}
        aria-label={savedId ? `Remove saved keyword ${keyword}` : `Save keyword ${keyword}`}
        onClick={() => (savedId ? remove.mutate(savedId) : save.mutate({ keyword, source }))}>
        {savedId ? <BookmarkCheck className="h-3.5 w-3.5 text-[var(--accent)]" aria-hidden="true" /> : <Bookmark className="h-3.5 w-3.5" aria-hidden="true" />}
        {savedId ? 'Saved' : 'Save'}
      </Button>
      {error && <span role="alert" className="text-[11px] text-[var(--critical)]">{errorMessage(error, 'Could not update the keyword.')}</span>}
    </span>
  );
}
