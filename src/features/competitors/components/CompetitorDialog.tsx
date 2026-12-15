import { type FormEvent, useState } from 'react';
import { Button } from '@/src/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/src/components/ui/dialog';
import { Input } from '@/src/components/ui/input';
import { NativeSelect } from '@/src/components/ui/native-select';
import { Textarea } from '@/src/components/ui/textarea';
import { FormField } from '@/src/components/shared/FormField';
import { type Competitor, type CompetitorRelevance, RELEVANCES } from '@/src/lib/api/competitorSchemas';
import { errorMessage } from '@/src/features/audit/useAudit';
import { RELEVANCE_LABELS } from '../format';
import { useAddCompetitor, useUpdateCompetitor } from '../useCompetitors';

export type DialogState = { mode: 'add'; url: string } | { mode: 'edit'; competitor: Competitor };

/** Add a competitor by address, or edit its name, relevance and note. The server checks the address again. */
export function CompetitorDialog({ projectId, state, onClose }: { projectId: string; state: DialogState; onClose: () => void }) {
  const editing = state.mode === 'edit' ? state.competitor : null;
  const [url, setUrl] = useState(state.mode === 'add' ? state.url : '');
  const [name, setName] = useState(editing?.name ?? '');
  const [relevance, setRelevance] = useState<CompetitorRelevance>(editing?.relevance ?? 'unknown');
  const [note, setNote] = useState(editing?.note ?? '');
  const add = useAddCompetitor(projectId);
  const save = useUpdateCompetitor(projectId);
  const pending = add.isPending || save.isPending;
  const error = add.error ?? save.error;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const details = { name, relevance, note };
    if (editing) save.mutate({ ...details, id: editing.id }, { onSuccess: onClose });
    else if (url.trim()) add.mutate({ ...details, url }, { onSuccess: onClose });
  };
  return (
    <Dialog open onOpenChange={(open) => { if (!open && !pending) onClose(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{editing ? `Edit ${editing.name ?? editing.domain}` : 'Add a competitor'}</DialogTitle>
          <DialogDescription>
            {editing ? editing.domain : 'Asimply reads only public pages and follows robots.txt. Adding a website gives no rights over it and never changes it.'}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          {!editing && (
            <FormField id="competitor-url" label="Website" hint="The domain is enough, for example example.com.">
              {(control) => <Input {...control} value={url} onChange={(event) => setUrl(event.target.value)} maxLength={2048} inputMode="url" autoComplete="off" required />}
            </FormField>
          )}
          <FormField id="competitor-name" label="Name (optional)">
            {(control) => <Input {...control} value={name} onChange={(event) => setName(event.target.value)} maxLength={120} autoComplete="off" />}
          </FormField>
          <FormField id="competitor-relevance" label="How closely do they compete with you?" hint="Your judgement. It decides how much their pages count in the opportunities.">
            {(control) => (
              <NativeSelect {...control} value={relevance} onChange={(event) => setRelevance(event.target.value as CompetitorRelevance)} className="w-full">
                {RELEVANCES.map((id) => <option key={id} value={id}>{RELEVANCE_LABELS[id]}</option>)}
              </NativeSelect>
            )}
          </FormField>
          <FormField id="competitor-note" label="Note (optional)">
            {(control) => <Textarea {...control} value={note} onChange={(event) => setNote(event.target.value)} maxLength={500} rows={2} />}
          </FormField>
          {error && <p role="alert" className="text-sm text-critical">{errorMessage(error, 'The competitor could not be saved.')}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={pending}>Cancel</Button>
            <Button type="submit" loading={pending} disabled={!editing && !url.trim()}>{editing ? 'Save' : 'Add competitor'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
