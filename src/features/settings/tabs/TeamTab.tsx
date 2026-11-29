import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/src/components/ui/card';
import { useAppSession } from '@/src/lib/session';
import { useWorkspace } from '@/src/features/workspace/ProjectWorkspace';

export function TeamTab() {
  const { user } = useAppSession();
  const { organization, role } = useWorkspace();

  return (
    <Card>
      <CardHeader>
        <CardTitle>Team</CardTitle>
        <CardDescription>Your membership in {organization.name}.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex items-center justify-between gap-3 rounded-[8px] border border-[var(--border)] px-3.5 py-3 text-[13px]">
          <div className="min-w-0">
            <div className="truncate font-medium text-[var(--text-primary)]">{user?.fullName} (you)</div>
            <div className="truncate text-[12px] text-[var(--text-muted)]">{user?.email}</div>
          </div>
          <span className="shrink-0 rounded-[4px] border border-[var(--border)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--text-secondary)]">
            {role}
          </span>
        </div>
        <p className="text-[13px] text-[var(--text-secondary)]">
          Inviting teammates, listing other members and changing roles are not available yet.
        </p>
      </CardContent>
    </Card>
  );
}
