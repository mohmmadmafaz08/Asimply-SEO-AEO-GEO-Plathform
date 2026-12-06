import { Link } from 'react-router-dom';
import { PlugZap, Search } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/src/components/ui/card';
import { Skeleton } from '@/src/components/ui/skeleton';
import { formatDateTime } from '@/src/lib/utils';
import { useWorkspace } from '@/src/features/workspace/ProjectWorkspace';
import { connectionText } from '@/src/features/seo/components/SeoHeader';
import { useGscConfigured, useSeoStatus } from '@/src/features/seo/useSeo';
import { seoPath } from '@/src/features/seo/seoParams';

function SearchConsoleRow() {
  const { project } = useWorkspace();
  const status = useSeoStatus(project.id);
  const configured = useGscConfigured();
  const connection = status.data?.connection ?? null;
  const text = status.isPending ? null
    : status.isError ? 'Status could not be loaded'
    : configured.data === false && (!connection || connection.status === 'disconnected') ? 'Not configured on this server'
    : connectionText(status.data);
  return (
    <li className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex items-start gap-3">
        <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-[7px] border border-[var(--border)] text-[var(--accent)]">
          <Search className="h-4 w-4" aria-hidden="true" />
        </span>
        <div className="space-y-0.5">
          <p className="text-[14px] font-medium text-[var(--text-primary)]">Google Search Console</p>
          <p className="text-[12px] text-[var(--text-secondary)]">Read-only access to measured clicks, impressions, CTR and average position.</p>
          {text === null ? <Skeleton className="h-4 w-40" /> : (
            <p className="text-[12px] text-[var(--text-primary)]">
              {text}
              {connection?.status === 'active' && connection.property_url && <> · {connection.property_url}</>}
              {connection?.last_sync_at && <> · last synchronized {formatDateTime(connection.last_sync_at)}</>}
            </p>
          )}
        </div>
      </div>
      <Link to={seoPath(project.id)} className="text-[13px] font-medium text-[var(--accent)] hover:underline">Manage in SEO Intelligence</Link>
    </li>
  );
}

export function IntegrationsTab() {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Integrations</CardTitle>
        <CardDescription>Connections to search, analytics and CMS services. A service is shown as connected only after the provider accepted the connection.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <ul className="divide-y divide-[var(--border)] rounded-[10px] border border-[var(--border)]">
          <SearchConsoleRow />
        </ul>
        <div className="flex items-start gap-2 text-[12px] text-[var(--text-secondary)]">
          <PlugZap className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <p>Google Analytics 4, Bing Webmaster Tools and WordPress are not available yet.</p>
        </div>
      </CardContent>
    </Card>
  );
}
