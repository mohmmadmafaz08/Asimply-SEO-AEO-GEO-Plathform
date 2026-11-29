import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ExternalLink } from 'lucide-react';
import { PageHeader } from '@/src/components/layout/PageHeader';
import { Card, CardContent, CardHeader, CardTitle } from '@/src/components/ui/card';
import { Button } from '@/src/components/ui/button';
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
          <Button asChild variant="outline" size="sm">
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
          message={query.error instanceof Error ? query.error.message : 'Could not load competitors.'}
          onRetry={() => void query.refetch()}
        />
      ) : competitors.length === 0 ? (
        <EmptyState
          title="No competitors added"
          description="Add up to five competitor websites in the business context."
          secondaryAction={<Button asChild size="sm"><Link to={settingsPath}>Add competitors</Link></Button>}
        />
      ) : (
        <Card>
          <CardHeader>
            <CardTitle>Saved competitors ({competitors.length})</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <ul className="divide-y divide-[var(--border)] rounded-[8px] border border-[var(--border)]">
              {competitors.map((url) => (
                <li key={url} className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-[13px]">
                  <span className="truncate font-mono text-[12px] text-[var(--text-primary)]">{url}</span>
                  <a href={url} target="_blank" rel="noreferrer"
                    className="inline-flex shrink-0 items-center gap-1 text-[12px] text-[var(--accent)] hover:underline">
                    Open
                    <ExternalLink className="h-3 w-3" aria-hidden="true" />
                    <span className="sr-only">{url} in a new tab</span>
                  </a>
                </li>
              ))}
            </ul>
            <p className="text-[12px] text-[var(--text-muted)]">
              Competitor benchmarking is not available yet. These websites are not analysed or compared.
            </p>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
