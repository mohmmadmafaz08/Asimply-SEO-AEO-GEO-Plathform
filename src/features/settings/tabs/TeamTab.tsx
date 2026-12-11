import { Section } from '@/src/components/shared/Section';
import { useAppSession } from '@/src/lib/session';
import { useWorkspace } from '@/src/features/workspace/ProjectWorkspace';

export function TeamTab() {
  const { user } = useAppSession();
  const { organization, role } = useWorkspace();

  return (
    <Section title="Team" description={`Your membership in ${organization.name}.`}>
      <div className="flex items-center justify-between gap-4 border-y border-line py-2.5 text-sm">
        <div className="min-w-0">
          <p className="truncate font-medium text-primary">{user?.fullName} (you)</p>
          <p className="truncate text-xs text-secondary">{user?.email}</p>
        </div>
        <span className="shrink-0 capitalize text-secondary">{role}</span>
      </div>
      <p className="mt-3 text-sm text-secondary">
        Inviting teammates, listing other members and changing roles are not available yet.
      </p>
    </Section>
  );
}
