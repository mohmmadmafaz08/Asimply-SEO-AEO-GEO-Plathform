import { Link2, PlugZap, RefreshCw } from 'lucide-react';
import { EmptyState } from '@/src/components/shared/States';
import { Button } from '@/src/components/ui/button';
import type { SeoView } from '../view';

/**
 * Why there is no Search Console data to show, and the next real step. Returns null when data exists.
 * Never shows zeros in place of data that was not collected.
 */
export function SearchDataState({ view, what = 'Search Console data' }: { view: SeoView; what?: string }) {
  if (view.webScope) return null;
  const connection = view.status.connection;
  const syncing = view.status.sync && ['queued', 'running'].includes(view.status.sync.status);
  const connectButton = (label: string) => view.canEdit && view.configured ? (
    <Button onClick={view.onConnect}><Link2 className="h-3.5 w-3.5" aria-hidden="true" />{label}</Button>
  ) : undefined;

  if (view.configured === false && (!connection || connection.status === 'disconnected')) {
    return (
      <EmptyState icon={<PlugZap className="h-5 w-5" aria-hidden="true" />} title="Google Search Console is not configured"
        description={`This server has no Google OAuth client configured, so ${what.toLowerCase()} cannot be collected. An administrator adds the Google client ID, secret, redirect URI and encryption key to the server environment (see the setup guide).`} />
    );
  }
  if (!connection || connection.status === 'disconnected') {
    return (
      <EmptyState icon={<PlugZap className="h-5 w-5" aria-hidden="true" />} title="Search Console is not connected"
        description={`Connect Google Search Console (read-only) to see measured clicks, impressions, CTR and average position. ${view.canEdit ? '' : 'An owner, admin or editor can connect it.'}`}
        secondaryAction={connectButton('Connect Search Console')} />
    );
  }
  if (connection.status === 'reauth_required') {
    return (
      <EmptyState title="Search Console needs to be reconnected" description="Google no longer accepts the stored authorization. No data has been collected yet."
        secondaryAction={connectButton('Reconnect Search Console')} />
    );
  }
  if (connection.status === 'authorized') {
    return <EmptyState title="Select a Search Console property" description="Google access is granted. Choose the property for this website to start collecting data." />;
  }
  if (syncing) {
    return (
      <EmptyState icon={<RefreshCw className="h-5 w-5" aria-hidden="true" />} title="Collecting Search Console data"
        description="The first synchronization is running. Final data for up to the last 90 days appears here when it finishes (Search Console reports with a 2–3 day delay)." />
    );
  }
  return (
    <EmptyState title="No Search Console data collected yet"
      description="The property is connected, but no final day has been collected. Run a synchronization; Search Console data arrives 2–3 days after the day it describes." />
  );
}
