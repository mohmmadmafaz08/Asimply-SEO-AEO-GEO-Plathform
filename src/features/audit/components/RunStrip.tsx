import type { ReactNode } from 'react';
import type { AuditOverview } from '@/src/lib/api/auditSchemas';
import { formatDateTime } from '@/src/lib/utils';
import { formatDuration, runReference, SCOPE_LABELS } from '../model';

const ROBOTS: Record<string, string> = { found: 'Found and applied', not_found: 'None (everything allowed)', error: 'Could not be read' };

function Item({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 gap-1.5">
      <dt className="shrink-0 text-[var(--text-muted)]">{label}</dt>
      <dd className="min-w-0 truncate text-[var(--text-primary)]">{children}</dd>
    </div>
  );
}

/** Facts about the analysis run the figures come from. Values a run did not collect read "Not checked". */
export function RunStrip({ run }: { run: AuditOverview['run'] }) {
  const duration = run.started_at && run.finished_at ? Date.parse(run.finished_at) - Date.parse(run.started_at) : null;
  const notChecked = run.scope === 'homepage' ? 'Not checked (homepage analysis)' : 'Not checked';
  return (
    <dl aria-label="Analysis run" className="flex flex-wrap gap-x-5 gap-y-1.5 rounded-[8px] border border-[var(--border)] bg-[var(--surface-subtle)] px-3.5 py-2.5 text-[12px]">
      <Item label="Run"><span className="font-mono">{runReference(run.id)}</span></Item>
      <Item label="Scope">{SCOPE_LABELS[run.scope]}</Item>
      <Item label="Finished">{run.finished_at ? formatDateTime(run.finished_at) : 'Not finished'}</Item>
      <Item label="Duration">{formatDuration(duration !== null && duration >= 0 ? duration : null)}</Item>
      <Item label="robots.txt">{run.robots_status ? ROBOTS[run.robots_status] ?? run.robots_status : notChecked}</Item>
      <Item label="Sitemap URLs">
        {run.sitemap_urls_found === null ? notChecked : `${run.sitemap_urls_found.toLocaleString('en')}${run.sitemap_truncated ? ' (reading stopped at its limit)' : ''}`}
      </Item>
      {run.partial && <Item label="Coverage"><span className="font-medium">Partial</span></Item>}
    </dl>
  );
}
