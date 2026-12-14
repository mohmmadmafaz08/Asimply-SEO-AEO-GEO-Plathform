import { Eye, EyeOff } from 'lucide-react';
import { Button } from '@/src/components/ui/button';
import { errorMessage } from '@/src/features/audit/useAudit';
import { listScope, type SeoView } from '../view';
import { useMonitored, useMonitorPage, useStopMonitoringPage } from './useMonitoring';

/** Adds a page to (or removes it from) monitoring. Editors only; the database enforces the role and the 50-page limit. */
export function MonitorPageButton({ view, pageKey }: { view: SeoView; pageKey: string }) {
  const monitored = useMonitored(view.projectId, listScope(view).range);
  const add = useMonitorPage(view.projectId, view.organizationId);
  const stop = useStopMonitoringPage(view.projectId);
  const entry = monitored.data?.pages.find((page) => page.page_key === pageKey) ?? null;
  if (!view.canEdit) return entry ? <span className="text-xs text-secondary">Monitored</span> : null;
  if (monitored.isPending || monitored.isError) return null;
  const error = add.error ?? stop.error;
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      {entry ? (
        <Button size="sm" variant="outline" loading={stop.isPending} onClick={() => stop.mutate(entry.id)}>
          {!stop.isPending && <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />}Stop monitoring
        </Button>
      ) : (
        <Button size="sm" variant="outline" loading={add.isPending} onClick={() => add.mutate(pageKey)}>
          {!add.isPending && <Eye className="h-3.5 w-3.5" aria-hidden="true" />}Monitor this page
        </Button>
      )}
      {error && <span role="alert" className="text-xs text-critical">{errorMessage(error, 'Could not change monitoring for this page.')}</span>}
    </span>
  );
}
