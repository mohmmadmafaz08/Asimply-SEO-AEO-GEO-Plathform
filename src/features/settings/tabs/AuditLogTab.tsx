import { useQuery } from '@tanstack/react-query';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/src/components/ui/card';
import { EmptyState, ErrorState } from '@/src/components/shared/States';
import { Skeleton } from '@/src/components/ui/skeleton';
import { getVerificationAuditLog, toAuditEntry } from '@/src/lib/api/auditLogApi';
import { queryKeys } from '@/src/lib/api/queryKeys';
import { useAppSession } from '@/src/lib/session';
import { cn, formatDateTime } from '@/src/lib/utils';
import { useWorkspace } from '@/src/features/workspace/ProjectWorkspace';

const TONE_DOT = {
  neutral: 'bg-[var(--text-muted)]',
  success: 'bg-[var(--success)]',
  critical: 'bg-[var(--critical)]',
} as const;

export function AuditLogTab() {
  const { project } = useWorkspace();
  const { user } = useAppSession();
  const query = useQuery({
    queryKey: queryKeys.verificationAuditLog(project.id),
    queryFn: async () => {
      const result = await getVerificationAuditLog(project.id);
      if (!result.ok || !result.data) throw new Error(result.error?.message ?? 'Could not load the audit log.');
      return result.data;
    },
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle>Audit log</CardTitle>
        <CardDescription>Website ownership verification events for {project.domain}, newest first (up to 50).</CardDescription>
      </CardHeader>
      <CardContent>
        {query.isPending ? (
          <div className="space-y-2" role="status" aria-label="Loading audit log">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
          </div>
        ) : query.isError ? (
          <ErrorState
            message={query.error instanceof Error ? query.error.message : 'Could not load the audit log.'}
            onRetry={() => void query.refetch()}
          />
        ) : query.data.length === 0 ? (
          <EmptyState title="No events yet" description="Verification events for this website will appear here." />
        ) : (
          <ol className="divide-y divide-[var(--border)]">
            {query.data.map((row) => {
              const entry = toAuditEntry(row, user?.id ?? null);
              return (
                <li key={entry.id} className="flex items-start gap-3 py-3 text-[13px]">
                  <span aria-hidden="true" className={cn('mt-1.5 h-2 w-2 shrink-0 rounded-full', TONE_DOT[entry.tone])} />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                      <span className="font-medium text-[var(--text-primary)]">{entry.title}</span>
                      <time dateTime={entry.createdAt} className="text-[12px] tabular-nums text-[var(--text-muted)]">
                        {formatDateTime(entry.createdAt)}
                      </time>
                    </div>
                    <div className="text-[12px] text-[var(--text-secondary)]">
                      By {entry.actor}
                      {entry.detail && <> · <span className="break-words">{entry.detail}</span></>}
                    </div>
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </CardContent>
    </Card>
  );
}
