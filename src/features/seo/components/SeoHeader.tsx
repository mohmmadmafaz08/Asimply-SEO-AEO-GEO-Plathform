import { Link2, RefreshCw, Settings2 } from 'lucide-react';
import { PageHeader } from '@/src/components/layout/PageHeader';
import { MetaList } from '@/src/components/shared/MetaList';
import { Notice } from '@/src/components/shared/Notice';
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
    <div className="space-y-4">
      <PageHeader
        title="SEO Intelligence"
        description="Measured Google Search performance, keyword and page insights, and evidence-based opportunities for your verified website."
        meta={<MetaList items={[
          { label: 'Website', value: props.domain, mono: true },
          { label: 'Property', value: <span className="break-all">{connection?.property_url ?? 'None selected'}</span>, mono: true },
          { label: 'Data through', value: props.lastFinal ? formatDay(props.lastFinal) : 'No data collected' },
          { label: 'Last synchronization', value: connection?.last_sync_at ? formatDateTime(connection.last_sync_at) : 'Never' },
          { label: 'Status', value: <span role="status">{connectionText(status)}</span> },
        ]} />}
        actions={props.canEdit && props.configured !== false && (
          <>
            {needsConnect && (
              <Button onClick={props.onConnect} disabled={props.connecting || props.configured === null}>
                <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
                {props.connecting ? 'Opening Google…' : connection?.status === 'reauth_required' ? 'Reconnect Search Console' : 'Connect Search Console'}
              </Button>
            )}
            {active && (
              <Button variant="outline" onClick={props.onSync} disabled={props.syncing || syncing}
                title={syncing ? 'A synchronization is already running' : undefined}>
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />{syncing ? 'Synchronizing…' : 'Sync now'}
              </Button>
            )}
            {connection && connection.status !== 'disconnected' && (
              <Button variant="outline" onClick={props.onManage}>
                <Settings2 className="h-3.5 w-3.5" aria-hidden="true" />{connection.status === 'authorized' ? 'Select property' : 'Manage connection'}
              </Button>
            )}
          </>
        )}
      />

      {props.actionError && <p role="alert" className="text-sm text-critical">{props.actionError}</p>}

      {syncing && status.sync && (
        <p className="rounded-lg bg-subtle px-4 py-3 text-sm text-primary" aria-live="polite">
          Collecting final Search Console data{status.sync.range_start && status.sync.range_end ? ` for ${formatDay(status.sync.range_start)} – ${formatDay(status.sync.range_end)}` : ''}.
          {' '}{status.sync.rows_written.toLocaleString('en')} rows so far. Results below update when it finishes.
        </p>
      )}

      {connection?.status === 'reauth_required' && (
        <Notice tone="critical" role="alert" title="Search Console needs to be reconnected">
          {GSC_ERROR_TEXT[connection.last_error_code ?? ''] ?? 'Google no longer accepts the stored authorization.'} Collected data is kept and still shown.
        </Notice>
      )}
      {failedSync && !syncing && connection?.status === 'active' && (
        <Notice tone="critical" role="alert" title="The latest synchronization failed">
          {GSC_ERROR_TEXT[failedSync.error_code ?? ''] ?? failedSync.error_message ?? 'The synchronization did not finish.'}
          {failedSync.finished_at && ` ${formatDateTime(failedSync.finished_at)}`}
        </Notice>
      )}
    </div>
  );
}
