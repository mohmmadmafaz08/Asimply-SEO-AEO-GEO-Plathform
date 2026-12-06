import { AlertCircle, Link2, RefreshCw, Settings2 } from 'lucide-react';
import { Button } from '@/src/components/ui/button';
import type { SeoStatus } from '@/src/lib/api/seoSchemas';
import { formatDateTime } from '@/src/lib/utils';
import { formatDay } from '../dateRange';
import { GSC_ERROR_TEXT } from '../format';

type Props = {
  domain: string;
  status: SeoStatus;
  configured: boolean | null;
  canEdit: boolean;
  lastFinal: string | null;
  connecting: boolean;
  syncing: boolean;
  actionError: string | null;
  onConnect: () => void;
  onSync: () => void;
  onManage: () => void;
};

export function connectionText(status: SeoStatus): string {
  const connection = status.connection;
  if (!connection || connection.status === 'disconnected') return 'Search Console not connected';
  if (connection.status === 'reauth_required') return 'Reconnection required';
  if (connection.status === 'authorized') return 'Connected, no property selected';
  if (status.sync && ['queued', 'running'].includes(status.sync.status)) return 'Synchronizing';
  return 'Connected';
}

export function SeoHeader(props: Props) {
  const { status } = props;
  const connection = status.connection;
  const active = connection?.status === 'active';
  const syncing = Boolean(status.sync && ['queued', 'running'].includes(status.sync.status));
  const needsConnect = !connection || connection.status === 'disconnected' || connection.status === 'reauth_required';
  const failedSync = status.sync?.status === 'failed' ? status.sync : null;

  return (
    <div className="space-y-4 border-b border-[var(--border)] pb-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h1 className="font-display text-[24px] font-semibold leading-8 tracking-tight text-[var(--text-primary)]">SEO Intelligence</h1>
          <p className="mt-1 text-[14px] leading-5 text-[var(--text-secondary)]">
            Measured Google Search performance, keyword and page insights, and evidence-based opportunities for your verified website.
          </p>
          <dl className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-[12px]">
            <div className="flex gap-1.5"><dt className="text-[var(--text-secondary)]">Website</dt><dd className="font-mono text-[var(--text-primary)]">{props.domain}</dd></div>
            <div className="flex min-w-0 gap-1.5"><dt className="text-[var(--text-secondary)]">Property</dt>
              <dd className="min-w-0 break-all font-mono text-[var(--text-primary)]">{connection?.property_url ?? 'None selected'}</dd></div>
            <div className="flex gap-1.5"><dt className="text-[var(--text-secondary)]">Data through</dt>
              <dd className="text-[var(--text-primary)]">{props.lastFinal ? formatDay(props.lastFinal) : 'No data collected'}</dd></div>
            <div className="flex gap-1.5"><dt className="text-[var(--text-secondary)]">Last synchronization</dt>
              <dd className="text-[var(--text-primary)]">{connection?.last_sync_at ? formatDateTime(connection.last_sync_at) : 'Never'}</dd></div>
            <div className="flex gap-1.5"><dt className="text-[var(--text-secondary)]">Status</dt><dd role="status" className="text-[var(--text-primary)]">{connectionText(status)}</dd></div>
          </dl>
        </div>
        {props.canEdit && props.configured !== false && (
          <div className="flex flex-wrap gap-2">
            {needsConnect && (
              <Button size="sm" onClick={props.onConnect} disabled={props.connecting || props.configured === null}>
                <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
                {props.connecting ? 'Opening Google…' : connection?.status === 'reauth_required' ? 'Reconnect Search Console' : 'Connect Search Console'}
              </Button>
            )}
            {active && (
              <Button size="sm" variant="outline" onClick={props.onSync} disabled={props.syncing || syncing}
                title={syncing ? 'A synchronization is already running' : undefined}>
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />{syncing ? 'Synchronizing…' : 'Sync now'}
              </Button>
            )}
            {connection && connection.status !== 'disconnected' && (
              <Button size="sm" variant="outline" onClick={props.onManage}>
                <Settings2 className="h-3.5 w-3.5" aria-hidden="true" />{connection.status === 'authorized' ? 'Select property' : 'Manage connection'}
              </Button>
            )}
          </div>
        )}
      </div>

      {props.actionError && <p role="alert" className="text-[13px] text-[var(--critical)]">{props.actionError}</p>}

      {syncing && status.sync && (
        <p className="rounded-[8px] border border-[var(--border)] bg-[var(--surface-subtle)] p-3 text-[13px] text-[var(--text-primary)]" aria-live="polite">
          Collecting final Search Console data{status.sync.range_start && status.sync.range_end ? ` for ${formatDay(status.sync.range_start)} – ${formatDay(status.sync.range_end)}` : ''}.
          {' '}{status.sync.rows_written.toLocaleString('en')} rows so far. Results below update when it finishes.
        </p>
      )}

      {connection?.status === 'reauth_required' && (
        <Banner title="Search Console needs to be reconnected"
          text={`${GSC_ERROR_TEXT[connection.last_error_code ?? ''] ?? 'Google no longer accepts the stored authorization.'} Collected data is kept and still shown.`} />
      )}
      {failedSync && !syncing && connection?.status === 'active' && (
        <Banner title="The latest synchronization failed"
          text={`${GSC_ERROR_TEXT[failedSync.error_code ?? ''] ?? failedSync.error_message ?? 'The synchronization did not finish.'} ${failedSync.finished_at ? formatDateTime(failedSync.finished_at) : ''}`} />
      )}
    </div>
  );
}

function Banner({ title, text }: { title: string; text: string }) {
  return (
    <div role="alert" className="flex items-start gap-2.5 rounded-[8px] border border-[var(--critical)]/30 bg-[var(--critical-soft)] p-3.5 text-[13px]">
      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--critical)]" aria-hidden="true" />
      <div><p className="font-medium text-[var(--text-primary)]">{title}</p><p className="text-[var(--text-secondary)]">{text}</p></div>
    </div>
  );
}
