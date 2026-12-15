import { Bookmark, BookmarkCheck } from 'lucide-react';
import { Button } from '@/src/components/ui/button';
import type { SavedSource } from '@/src/lib/api/seoSchemas';
import { errorMessage } from '@/src/features/audit/useAudit';
import { useRemoveKeyword, useSaveKeyword } from '../useSeo';
import type { SeoView } from '../view';

type Props = { view: Pick<SeoView, 'projectId' | 'organizationId' | 'canEdit'>; keyword: string; source: SavedSource; savedId: string | null };

/** Save or remove a keyword. Editors only; the database enforces the same rule (RLS), the button only hides it. */
export function SaveKeywordButton({ view, keyword, source, savedId }: Props) {
  const save = useSaveKeyword(view.projectId, view.organizationId);
  const remove = useRemoveKeyword(view.projectId);
  if (!view.canEdit) return savedId ? <span className="text-xs text-secondary">Saved</span> : null;
  const pending = save.isPending || remove.isPending;
  const error = save.error ?? remove.error;
  return (
    <span className="inline-flex flex-col items-start gap-0.5">
      <Button size="sm" variant="ghost" disabled={pending} aria-pressed={savedId !== null}
        aria-label={savedId ? `Remove saved keyword ${keyword}` : `Save keyword ${keyword}`}
        onClick={() => (savedId ? remove.mutate(savedId) : save.mutate({ keyword, source }))}>
        {savedId ? <BookmarkCheck className="h-3.5 w-3.5 text-accent" aria-hidden="true" /> : <Bookmark className="h-3.5 w-3.5" aria-hidden="true" />}
        {savedId ? 'Saved' : 'Save'}
      </Button>
      {error && <span role="alert" className="text-xs text-critical">{errorMessage(error, 'Could not update the keyword.')}</span>}
    </span>
  );
}
