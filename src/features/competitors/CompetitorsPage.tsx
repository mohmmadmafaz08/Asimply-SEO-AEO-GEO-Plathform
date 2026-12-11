import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ExternalLink } from 'lucide-react';
import { PageHeader } from '@/src/components/layout/PageHeader';
import { Button } from '@/src/components/ui/button';
import { Section } from '@/src/components/shared/Section';
import { EmptyState, ErrorState } from '@/src/components/shared/States';
import { Skeleton } from '@/src/components/ui/skeleton';
import { authApi } from '@/src/lib/api/authApi';
import { useWorkspace } from '@/src/features/workspace/ProjectWorkspace';
import { projectPath } from '@/src/features/workspace/sections';
import { queryKeys } from '@/src/lib/api/queryKeys';

export function CompetitorsPage() {
  const { project } = useWorkspace();
  const settingsPath = projectPath(project.id, 'settings', 'business-context');
  const query = useQuery({
    queryKey: queryKeys.businessContext(project.id),
    queryFn: async () => {
      const result = await authApi.getBusinessContext(project.id);
      if (!result.ok) throw new Error(result.error?.message ?? 'Could not load competitors.');
      return result.data;
    },
  });
  const competitors = query.data?.competitorUrls ?? [];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Competitors"
        description="Competitor websites saved in this project's business context."
        actions={
          <Button asChild variant="outline">
            <Link to={settingsPath}>Edit competitors</Link>
          </Button>
        }
      />
      {query.isPending ? (
        <div className="space-y-2" role="status" aria-label="Loading competitors">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
        </div>
      ) : query.isError ? (
        <ErrorState
          title="Could not load competitors"
          message={query.error instanceof Error ? query.error.message : 'Could not load competitors.'}
          onRetry={() => void query.refetch()}
        />
      ) : competitors.length === 0 ? (
        <EmptyState
          title="No competitors added"
          description="Add up to five competitor websites in the business context."
          secondaryAction={<Button asChild><Link to={settingsPath}>Add competitors</Link></Button>}
        />
      ) : (
        <Section
          title="Saved competitors"
          meta={<span className="text-xs tabular-nums text-muted">{competitors.length} of 5</span>}
          description="Competitor benchmarking is not available yet. These websites are not analysed or compared."
          className="max-w-3xl"
        >
          <ul className="divide-y divide-line border-y border-line">
            {competitors.map((url) => (
              <li key={url} className="flex items-center justify-between gap-4 py-2.5">
                <span className="min-w-0 truncate font-mono text-xs text-primary" title={url}>{url}</span>
                <a href={url} target="_blank" rel="noreferrer"
                  className="inline-flex shrink-0 items-center gap-1 text-sm text-accent hover:underline pointer-coarse:py-2">
                  Open
                  <ExternalLink className="h-3 w-3" aria-hidden="true" />
                  <span className="sr-only">{url} in a new tab</span>
                </a>
              </li>
            ))}
          </ul>
        </Section>
      )}
    </div>
  );
}
