import { useNavigate } from 'react-router-dom';
import { Building2, Check, ChevronsUpDown, Plus } from 'lucide-react';
import { Button } from '@/src/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/src/components/ui/popover';
import { useAppSession } from '@/src/lib/session';
import { useWorkspace } from '@/src/features/workspace/ProjectWorkspace';
import { onboardingPath } from '@/src/features/workspace/progress';

export function OrganizationSwitcher() {
  const { organizations, organizationRoles } = useAppSession();
  const { organization: current } = useWorkspace();
  const navigate = useNavigate();

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          aria-label={`Organization: ${current.name}`}
          className="h-8 max-w-[180px] justify-between gap-1.5 px-2"
        >
          <Building2 className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" aria-hidden="true" />
          <span className="hidden truncate sm:inline">{current.name}</span>
          <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64">
        <div className="px-2.5 py-1 text-[11px] font-medium text-[var(--text-muted)]">Organizations</div>
        {organizations.map((organization) => (
          <DropdownMenuItem
            key={organization.id}
            onClick={() => {
              if (organization.id !== current.id) navigate(`/app?org=${encodeURIComponent(organization.id)}`);
            }}
            className="justify-between"
          >
            <span className="min-w-0">
              <span className="block truncate">{organization.name}</span>
              <span className="block text-[11px] text-[var(--text-muted)]">
                {organizationRoles[organization.id] ?? 'member'}
              </span>
            </span>
            {organization.id === current.id && (
              <Check className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" aria-hidden="true" />
            )}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => navigate(onboardingPath({ mode: 'new-organization' }))}>
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          New organization
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
