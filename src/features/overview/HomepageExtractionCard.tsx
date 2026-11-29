import { useQuery } from '@tanstack/react-query';
import { Globe, RefreshCw } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/src/components/ui/card';
import { Button } from '@/src/components/ui/button';
import { ErrorState } from '@/src/components/shared/States';
import { authApi } from '@/src/lib/api/authApi';
import type { HomepageAnalysis } from '@/src/lib/api/projectApi';
import { formatDateTime } from '@/src/lib/utils';

const HEADING_PREVIEW = 12;

async function extractHomepage(projectId: string): Promise<HomepageAnalysis & { retrievedAt: string }> {
  const result = await authApi.startAnalysis(projectId);
  if (!result.ok || !result.data) {
    throw new Error(result.error?.message ?? 'Could not retrieve the homepage.');
  }
  return { ...result.data, retrievedAt: new Date().toISOString() };
}

function Result({ data }: { data: HomepageAnalysis & { retrievedAt: string } }) {
  const headings = data.headings.slice(0, HEADING_PREVIEW);
  return (
    <div className="space-y-4">
      <dl className="grid gap-3 text-[13px] sm:grid-cols-2">
        <div className="sm:col-span-2">
          <dt className="font-medium text-[var(--text-primary)]">Fetched URL</dt>
          <dd className="break-all font-mono text-[12px] text-[var(--text-secondary)]">{data.websiteUrl}</dd>
        </div>
        <div>
          <dt className="font-medium text-[var(--text-primary)]">Page title</dt>
          <dd className="text-[var(--text-secondary)]">{data.title ?? 'Not found'}</dd>
        </div>
        <div>
          <dt className="font-medium text-[var(--text-primary)]">HTTP status</dt>
          <dd className="tabular-nums text-[var(--text-secondary)]">{data.httpStatus ?? 'Not reported'}</dd>
        </div>
        <div className="sm:col-span-2">
          <dt className="font-medium text-[var(--text-primary)]">Meta description</dt>
          <dd className="text-[var(--text-secondary)]">{data.metaDescription ?? 'Not found'}</dd>
        </div>
        <div>
          <dt className="font-medium text-[var(--text-primary)]">Headings</dt>
          <dd className="tabular-nums text-[var(--text-secondary)]">{data.headings.length}</dd>
        </div>
        <div>
          <dt className="font-medium text-[var(--text-primary)]">Links found</dt>
          <dd className="tabular-nums text-[var(--text-secondary)]">{data.links.length}</dd>
        </div>
      </dl>
      {headings.length > 0 && (
        <div>
          <h3 className="text-[13px] font-medium text-[var(--text-primary)]">Heading outline</h3>
          <ul className="mt-1.5 space-y-1 text-[13px] text-[var(--text-secondary)]">
            {headings.map((heading, index) => (
              <li key={`${heading.level}-${index}`} className="truncate">
                <span className="mr-2 font-mono text-[11px] text-[var(--text-muted)]">{heading.level}</span>
                {heading.text}
              </li>
            ))}
          </ul>
          {data.headings.length > HEADING_PREVIEW && (
            <p className="mt-1 text-[12px] text-[var(--text-muted)]">
              and {data.headings.length - HEADING_PREVIEW} more
            </p>
          )}
        </div>
      )}
      <p className="text-[12px] text-[var(--text-muted)]">Retrieved {formatDateTime(data.retrievedAt)}</p>
    </div>
  );
}

export function HomepageExtractionCard({ projectId, domain }: { projectId: string; domain: string }) {
  // Session-only: kept in the in-memory query cache while the tab is open, never saved.
  const query = useQuery({
    queryKey: ['homepage-extraction', projectId],
    queryFn: () => extractHomepage(projectId),
    enabled: false,
    retry: false,
    staleTime: Infinity,
    gcTime: 60 * 60 * 1000,
  });
  const running = query.isFetching;

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle>Homepage extraction</CardTitle>
            <CardDescription className="mt-1">
              Fetches the live homepage of {domain} through Firecrawl and lists what it contains. The result
              is shown for this browser session only and is not saved.
            </CardDescription>
          </div>
          {query.data && !running && (
            <Button variant="outline" size="sm" onClick={() => void query.refetch()}>
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Run again
            </Button>
          )}
        </div>
      </CardHeader>
      <CardContent>
        {running ? (
          <p role="status" className="text-[13px] text-[var(--text-secondary)]">
            Fetching the homepage. This usually takes a few seconds; keep this page open until it finishes.
          </p>
        ) : query.isError && !query.data ? (
          <ErrorState
            title="Homepage extraction failed"
            message={query.error instanceof Error ? query.error.message : 'Could not retrieve the homepage.'}
            onRetry={() => void query.refetch()}
          />
        ) : query.data ? (
          <Result data={query.data} />
        ) : (
          <div className="flex flex-col items-start gap-3">
            <p className="text-[13px] text-[var(--text-secondary)]">
              No extraction has been run in this session.
            </p>
            <Button size="sm" onClick={() => void query.refetch()}>
              <Globe className="h-3.5 w-3.5" aria-hidden="true" />
              Extract homepage
            </Button>
          </div>
        )}
        {query.isError && query.data && !running && (
          <p role="alert" className="mt-3 text-[12px] text-[var(--critical)]">
            The latest run failed: {query.error instanceof Error ? query.error.message : 'unknown error'}. Showing the previous result.
          </p>
        )}
      </CardContent>
    </Card>
  );
}
