import { useQuery } from '@tanstack/react-query';
import { Dot } from '@/src/components/shared/Dot';
import { Section } from '@/src/components/shared/Section';
import { EmptyState, ErrorState } from '@/src/components/shared/States';
import { Skeleton } from '@/src/components/ui/skeleton';
import { type AuditEntry, getVerificationAuditLog, toAuditEntry } from '@/src/lib/api/auditLogApi';
import { queryKeys } from '@/src/lib/api/queryKeys';
import { useAppSession } from '@/src/lib/session';
import { formatDateTime } from '@/src/lib/utils';
import { useWorkspace } from '@/src/features/workspace/ProjectWorkspace';

function AuditRow({ entry }: { entry: AuditEntry }) {
  return (
    <li className="flex items-start gap-3 py-2.5 text-sm">
      <Dot tone={entry.tone} className="mt-1.5" />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4">
          <span className="font-medium text-primary">{entry.title}</span>
          <time dateTime={entry.createdAt} className="text-xs tabular-nums text-muted">{formatDateTime(entry.createdAt)}</time>
        </div>
        <p className="break-words text-xs text-secondary">By {entry.actor}{entry.detail && ` · ${entry.detail}`}</p>
      </div>
    </li>
  );
}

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
    <Section title="Audit log" description={`Website ownership verification events for ${project.domain}, newest first (up to 50).`}>
      {query.isPending ? (
        <div className="space-y-2" role="status" aria-label="Loading audit log">
          <Skeleton className="h-11 w-full" />
          <Skeleton className="h-11 w-full" />
          <Skeleton className="h-11 w-full" />
        </div>
      ) : query.isError ? (
        <ErrorState
          title="Could not load the audit log"
          message={query.error instanceof Error ? query.error.message : 'The request did not finish.'}
          onRetry={() => void query.refetch()}
        />
      ) : query.data.length === 0 ? (
        <EmptyState title="No events yet" description="Verification events for this website will appear here." />
      ) : (
        <ol className="divide-y divide-line border-y border-line">
          {query.data.map((row) => <AuditRow key={row.id} entry={toAuditEntry(row, user?.id ?? null)} />)}
        </ol>
      )}
    </Section>
  );
}
