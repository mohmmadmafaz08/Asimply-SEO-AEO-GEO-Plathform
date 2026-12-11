import { MetaList } from '@/src/components/shared/MetaList';
import type { AuditOverview } from '@/src/lib/api/auditSchemas';
import { formatDateTime } from '@/src/lib/utils';
import { formatDuration, runReference, SCOPE_LABELS } from '../model';
import { ROBOTS_STATUS as ROBOTS } from '../indexabilityModel';

/** Facts about the analysis run the figures come from. Values a run did not collect read "Not checked". */
export function RunStrip({ run }: { run: AuditOverview['run'] }) {
  const duration = run.started_at && run.finished_at ? Date.parse(run.finished_at) - Date.parse(run.started_at) : null;
  const notChecked = run.scope === 'homepage' ? 'Not checked (homepage analysis)' : 'Not checked';
  return (
    <MetaList label="Analysis run" items={[
      { label: 'Run', value: runReference(run.id), mono: true },
      { label: 'Scope', value: SCOPE_LABELS[run.scope] },
      { label: 'Finished', value: run.finished_at ? formatDateTime(run.finished_at) : 'Not finished' },
      { label: 'Duration', value: formatDuration(duration !== null && duration >= 0 ? duration : null) },
      { label: 'robots.txt', value: run.robots_status ? ROBOTS[run.robots_status] ?? run.robots_status : notChecked },
      { label: 'Sitemap URLs', value: run.sitemap_urls_found === null ? notChecked
        : `${run.sitemap_urls_found.toLocaleString('en')}${run.sitemap_truncated ? ' (reading stopped at its limit)' : ''}` },
      ...(run.partial ? [{ label: 'Coverage', value: 'Partial' }] : []),
    ]} />
  );
}
