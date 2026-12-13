import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { type Tone, StatusText } from '@/src/components/shared/Dot';
import { Section } from '@/src/components/shared/Section';
import { Button } from '@/src/components/ui/button';
import { Skeleton } from '@/src/components/ui/skeleton';
import type { SeoStatus } from '@/src/lib/api/seoSchemas';
import { formatDateTime } from '@/src/lib/utils';
import { useWorkspace } from '@/src/features/workspace/ProjectWorkspace';
import { connectionText } from '@/src/features/seo/components/SeoHeader';
import { useGscConfigured, useSeoStatus } from '@/src/features/seo/useSeo';
import { seoPath } from '@/src/features/seo/seoParams';
import { WordpressRow } from '@/src/features/wordpress/WordpressRow';

const CONNECTION_TONES: Record<string, Tone> = { active: 'success', authorized: 'medium', reauth_required: 'critical' };

/** Services that have no integration yet. They show no status, because there is nothing to connect. */
const NOT_AVAILABLE = [
  { name: 'Google Analytics 4', purpose: 'Measured visits and engagement.' },
  { name: 'Bing Webmaster Tools', purpose: 'Measured Bing search performance.' },
];

function IntegrationRow({ name, purpose, status, action }: { name: string; purpose: string; status: ReactNode; action?: ReactNode }) {
  return (
    <li className="flex flex-col gap-2 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
      <div className="min-w-0 space-y-0.5">
        <p className="text-sm font-medium text-primary">{name}</p>
        <p className="text-xs text-secondary">{purpose}</p>
        {status}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </li>
  );
}

function ConnectionFacts({ status, text }: { status: SeoStatus | undefined; text: string }) {
  const connection = status?.connection ?? null;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 pt-1 text-xs text-secondary">
      <StatusText tone={CONNECTION_TONES[connection?.status ?? ''] ?? 'neutral'}>{text}</StatusText>
      {connection?.status === 'active' && connection.property_url && <span className="break-all font-mono">{connection.property_url}</span>}
      {connection?.last_sync_at && <span className="tabular-nums">Last synchronized {formatDateTime(connection.last_sync_at)}</span>}
    </div>
  );
}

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
    <IntegrationRow
      name="Google Search Console"
      purpose="Read-only access to measured clicks, impressions, CTR and average position."
      status={text === null
        ? <Skeleton className="mt-1 h-4 w-40" />
        : <ConnectionFacts status={status.data} text={text} />}
      action={<Button asChild variant="outline"><Link to={seoPath(project.id)}>Manage in SEO Intelligence</Link></Button>}
    />
  );
}

export function IntegrationsTab() {
  return (
    <Section
      title="Integrations"
      description="Connections to search, analytics and CMS services. A service is shown as connected only after the provider accepted the connection."
    >
      <ul className="divide-y divide-line border-y border-line">
        <SearchConsoleRow />
        <WordpressRow />
        {NOT_AVAILABLE.map((item) => (
          <IntegrationRow key={item.name} name={item.name} purpose={item.purpose}
            status={<p className="pt-1 text-xs text-muted">Not available yet</p>} />
        ))}
      </ul>
    </Section>
  );
}
