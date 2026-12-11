import { createContext, useContext, useEffect } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { EmptyState } from '@/src/components/shared/States';
import { AppShell } from '@/src/components/layout/AppShell';
import { useAppSession } from '@/src/lib/session';
import type { Organization, Project } from '@/src/lib/types';
import type { OrganizationRole } from '@/src/lib/api/workspaceDataApi';
import { CopilotProvider } from '@/src/features/ai/CopilotContext';
import { nextProjectStep, onboardingPath } from './progress';

export type WorkspaceContextValue = {
  project: Project;
  organization: Organization;
  role: OrganizationRole;
};

/** Exported so tests can render workspace pages without a signed-in session. */
export const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

/** The project, organization and role for the current /app/p/:projectId route. */
export function useWorkspace(): WorkspaceContextValue {
  const value = useContext(WorkspaceContext);
  if (!value) throw new Error('useWorkspace must be used inside a project workspace route');
  return value;
}

export function canEditProject(role: OrganizationRole): boolean {
  return role === 'owner' || role === 'admin' || role === 'editor';
}

export function canManageOrganization(role: OrganizationRole): boolean {
  return role === 'owner' || role === 'admin';
}

/**
 * Resolves :projectId against the projects the signed-in user can read. Row Level
 * Security limits that list to the user's organizations, so an unknown ID and another
 * tenant's ID look the same here. The database enforces the same rule on every query.
 */
export function ProjectWorkspace() {
  const { projectId } = useParams();
  const navigate = useNavigate();
  const { projects, organizations, organizationRoles, rememberSelection } = useAppSession();
  const project = projects.find((candidate) => candidate.id === projectId) ?? null;
  const organization = organizations.find((candidate) => candidate.id === project?.organizationId) ?? null;
  const role = organization ? organizationRoles[organization.id] : undefined;

  useEffect(() => {
    if (project) rememberSelection(project.organizationId, project.id);
  }, [project, rememberSelection]);

  if (!project || !organization || !role) {
    return (
      <div className="mx-auto max-w-xl px-4 py-16">
        <EmptyState
          title="Website project not available"
          description="This project does not exist, has been archived, or belongs to an organization you are not a member of."
          actionLabel="Go to my workspace"
          onAction={() => navigate('/app', { replace: true })}
        />
      </div>
    );
  }
  if (nextProjectStep(project)) {
    return <Navigate to={onboardingPath({ projectId: project.id })} replace />;
  }

  return (
    <WorkspaceContext.Provider value={{ project, organization, role }}>
      <CopilotProvider projectId={project.id}>
        <AppShell />
      </CopilotProvider>
    </WorkspaceContext.Provider>
  );
}
