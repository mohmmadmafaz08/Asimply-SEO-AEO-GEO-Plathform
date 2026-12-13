import { useState } from 'react';
import { ConfirmDialog } from '@/src/components/shared/ConfirmDialog';
import { StatusText } from '@/src/components/shared/Dot';
import { Notice } from '@/src/components/shared/Notice';
import { Button } from '@/src/components/ui/button';
import { Skeleton } from '@/src/components/ui/skeleton';
import type { WpConnection, WpConnectResult, WpStatus } from '@/src/lib/api/wordpressSchemas';
import { formatDateTime } from '@/src/lib/utils';
import { errorMessage } from '@/src/features/audit/useAudit';
import { canManageOrganization, useWorkspace } from '@/src/features/workspace/ProjectWorkspace';
import { CheckList, ConnectDialog, SetupGuide } from './ConnectDialog';
import { connectionView, limitsText, resultView, SEO_PLUGIN_LABELS, type WpView } from './connectionModel';
import { useDisconnectWordpress, useTestWordpress, useWordpressStatus } from './useWordpress';

const MANAGE_NOTE = 'Only an owner or admin can connect, test or disconnect WordPress.';

function seoPluginText(connection: WpConnection): string {
  if (!connection.seo_plugin) return 'Not reported';
  const name = SEO_PLUGIN_LABELS[connection.seo_plugin];
  if (connection.seo_plugin === 'none') return 'None found';
  const version = connection.seo_plugin_version ? ` ${connection.seo_plugin_version}` : '';
  return `${name}${version}${connection.seo_plugin_supported === false ? ' (version not supported)' : ''}`;
}

function ConnectionFacts({ status, view }: { status: WpStatus; view: WpView }) {
  const connection = status.connection;
  const active = connection && connection.status !== 'disconnected';
  return (
    <div className="space-y-3">
      <p className="break-words text-xs text-secondary">{view.detail}</p>
      {active && (
        <dl className="grid gap-x-6 gap-y-1 text-xs sm:grid-cols-2">
          <div className="flex gap-2"><dt className="text-muted">Connector</dt><dd className="text-primary">{connection.connector_version ?? 'Not reported'}</dd></div>
          <div className="flex gap-2"><dt className="text-muted">WordPress</dt><dd className="text-primary">{connection.wp_version ?? 'Not reported'}</dd></div>
          <div className="flex gap-2"><dt className="text-muted">SEO plugin</dt><dd className="text-primary">{seoPluginText(connection)}</dd></div>
          <div className="flex gap-2"><dt className="text-muted">Connected</dt><dd className="tabular-nums text-primary">{formatDateTime(connection.connected_at)}</dd></div>
          {connection.last_error_code && (
            <div className="flex gap-2"><dt className="text-muted">Last error</dt><dd className="font-mono text-primary">{connection.last_error_code}</dd></div>
          )}
        </dl>
      )}
      {status.limits && <p className="text-xs tabular-nums text-secondary">{limitsText(status.limits)} (this site, per day)</p>}
      {active && connection.checks.length > 0 && (
        <details>
          <summary className="w-fit text-xs font-medium text-accent hover:underline">Connection checks</summary>
          <div className="mt-2"><CheckList checks={connection.checks} /></div>
        </details>
      )}
      {(view.kind === 'connector_missing' || view.kind === 'connector_outdated') && (
        <details>
          <summary className="w-fit text-xs font-medium text-accent hover:underline">How to install the Asimply Connector</summary>
          <div className="mt-2"><SetupGuide /></div>
        </details>
      )}
    </div>
  );
}

function TestResult({ result }: { result: WpConnectResult }) {
  if (result.connected && resultView(result).kind === 'connected') return <Notice tone="success" role="status">Connection test passed.</Notice>;
  const view = resultView(result);
  return (
    <div role="alert" className="space-y-2">
      <Notice tone="critical" title={view.label}>{view.detail}</Notice>
      <CheckList checks={result.checks} />
    </div>
  );
}

/** Settings → Integrations → WordPress: the status from the server, the failing check verbatim, and owner/admin controls. */
export function WordpressRow() {
  const { project, role } = useWorkspace();
  const manage = canManageOrganization(role);
  const status = useWordpressStatus(project.id);
  const test = useTestWordpress(project.id);
  const disconnect = useDisconnectWordpress(project.id);
  const [connectOpen, setConnectOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [revoke, setRevoke] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<WpConnectResult | null>(null);
  const [connected, setConnected] = useState(false);
  const view = status.data ? connectionView(status.data) : null;
  const connection = status.data?.connection ?? null;
  const siteUrl = connection?.site_url ?? project.normalizedUrl;
  const mutationError = test.error ?? disconnect.error;

  const actions = manage && view && view.kind !== 'not_configured' && (
    <div className="flex shrink-0 flex-wrap gap-2">
      {view.kind === 'not_connected' && <Button onClick={() => { setRevoke(null); setConnectOpen(true); }}>Connect WordPress</Button>}
      {view.kind === 'reauth' && <Button onClick={() => setConnectOpen(true)}>Reconnect</Button>}
      {view.kind !== 'not_connected' && view.kind !== 'reauth' && (
        <Button variant="outline" loading={test.isPending}
          onClick={() => { setConnected(false); test.mutate(undefined, { onSuccess: setTestResult }); }}>Test again</Button>
      )}
      {view.kind !== 'not_connected' && <Button variant="ghost" onClick={() => setConfirmOpen(true)}>Disconnect</Button>}
    </div>
  );

  return (
    <li className="space-y-3 py-3.5" aria-label="WordPress">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between sm:gap-6">
        <div className="min-w-0 space-y-0.5">
          <p className="text-sm font-medium text-primary">WordPress</p>
          <p className="text-xs text-secondary">Applies approved SEO titles and meta descriptions through the Asimply Connector plugin.</p>
          {status.isPending ? <div role="status" aria-label="Loading the WordPress connection"><Skeleton className="mt-1 h-4 w-40" /></div>
            : status.isError ? <div className="pt-1"><StatusText tone="critical">Status could not be loaded</StatusText></div>
            : view && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 pt-1 text-xs text-secondary">
                <StatusText tone={view.tone}>{view.label}</StatusText>
                {connection && connection.status !== 'disconnected' && <span className="break-all font-mono">{siteUrl}</span>}
                {connection?.last_checked_at && <span className="tabular-nums">Last checked {formatDateTime(connection.last_checked_at)}</span>}
              </div>
            )}
        </div>
        {actions}
      </div>
      {status.isError && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-critical-soft px-4 py-3 text-sm">
          <span className="text-secondary">{errorMessage(status.error, 'Could not load the WordPress connection.')}</span>
          <Button size="sm" variant="outline" onClick={() => void status.refetch()}>Retry</Button>
        </div>
      )}
      {status.data && view && <ConnectionFacts status={status.data} view={view} />}
      {connected && <Notice tone="success" role="status">WordPress connected. Every check passed.</Notice>}
      {testResult && !test.isPending && <TestResult result={testResult} />}
      {revoke && (
        <Notice tone="info" role="status" title="WordPress disconnected. The stored Application Password was deleted.">
          <span className="block break-words">{revoke}</span>
        </Notice>
      )}
      {mutationError && <p role="alert" className="text-sm text-critical">{errorMessage(mutationError, 'The WordPress request failed.')}</p>}
      {!manage && view && view.kind !== 'not_configured' && <p className="text-xs text-muted">{MANAGE_NOTE}</p>}
      {manage && (
        <>
          <ConnectDialog projectId={project.id} siteUrl={siteUrl} open={connectOpen} onOpenChange={setConnectOpen}
            onConnected={() => { setConnected(true); setTestResult(null); setRevoke(null); }} />
          <ConfirmDialog open={confirmOpen} onOpenChange={setConfirmOpen} destructive confirmLabel="Disconnect" loading={disconnect.isPending}
            title="Disconnect WordPress?"
            description="Asimply deletes the stored Application Password and stops applying changes to this site. Tasks and their history are kept."
            onConfirm={() => disconnect.mutate(undefined, { onSuccess: (data) => { setRevoke(data.revoke_instructions); setTestResult(null); setConnected(false); setConfirmOpen(false); } })} />
        </>
      )}
    </li>
  );
}
