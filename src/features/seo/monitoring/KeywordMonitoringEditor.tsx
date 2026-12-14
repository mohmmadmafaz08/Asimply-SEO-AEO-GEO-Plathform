import { type FormEvent, useState } from 'react';
import { Button } from '@/src/components/ui/button';
import { Input } from '@/src/components/ui/input';
import { NativeSelect } from '@/src/components/ui/native-select';
import type { MonitoredKeyword, MonitoredPage } from '@/src/lib/api/monitoringSchemas';
import { normalizeGroup, validGroup } from '@/src/lib/api/monitoringApi';
import { errorMessage } from '@/src/features/audit/useAudit';
import { useUpdateKeywordMonitoring } from './useMonitoring';

type PageOption = { key: string; label: string };

/** The pages a keyword can target: its current target, its top landing page and the monitored pages (no duplicates). */
export function targetOptions(keyword: MonitoredKeyword, pages: MonitoredPage[]): PageOption[] {
  const options = new Map<string, string>();
  if (keyword.target_page_key) options.set(keyword.target_page_key, keyword.target_page ?? 'Current target page');
  if (keyword.top_page?.page_key) options.set(keyword.top_page.page_key, `${keyword.top_page.page ?? 'Top landing page'} (top landing page)`);
  for (const page of pages) if (!options.has(page.page_key)) options.set(page.page_key, page.page ?? 'Monitored page');
  return [...options].map(([key, label]) => ({ key, label }));
}

/** Topic group and target landing page of one saved keyword (editors; RLS and column grants enforce it again). */
export function KeywordMonitoringEditor({ projectId, keyword, pages, groups, onDone }: {
  projectId: string; keyword: MonitoredKeyword; pages: MonitoredPage[]; groups: string[]; onDone: () => void;
}) {
  const [group, setGroup] = useState(keyword.topic_group ?? '');
  const [target, setTarget] = useState(keyword.target_page_key ?? '');
  const update = useUpdateKeywordMonitoring(projectId);
  const cleaned = normalizeGroup(group);
  const invalid = cleaned !== '' && !validGroup(cleaned);
  const options = targetOptions(keyword, pages);
  const listId = `groups-${keyword.id}`;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!invalid) update.mutate({ id: keyword.id, topicGroup: cleaned || null, targetPageKey: target || null }, { onSuccess: onDone });
  };
  return (
    <form onSubmit={submit} className="space-y-3 rounded-lg bg-subtle p-3" aria-label={`Monitoring of ${keyword.keyword}`}>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="space-y-1 text-xs">
          <span className="block font-medium text-primary">Topic group</span>
          <Input value={group} maxLength={60} list={listId} onChange={(event) => setGroup(event.target.value)} placeholder="For example: pricing" />
          <datalist id={listId}>{groups.map((name) => <option key={name} value={name} />)}</datalist>
        </label>
        <label className="space-y-1 text-xs">
          <span className="block font-medium text-primary">Target landing page</span>
          <NativeSelect className="w-full" value={target} onChange={(event) => setTarget(event.target.value)}>
            <option value="">No target page</option>
            {options.map((option) => <option key={option.key} value={option.key}>{option.label}</option>)}
          </NativeSelect>
          {options.length === 0 && <span className="block text-muted">Monitor a page, or wait until Search Console shows a landing page for this keyword.</span>}
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" size="sm" loading={update.isPending} disabled={invalid}>Save</Button>
        <Button type="button" size="sm" variant="ghost" onClick={onDone}>Cancel</Button>
        {invalid && <span role="alert" className="text-xs text-critical">Use 1 to 60 characters without &lt; or &gt;.</span>}
        {update.error && <span role="alert" className="text-xs text-critical">{errorMessage(update.error, 'Could not update the keyword.')}</span>}
      </div>
    </form>
  );
}
