import { Navigate, useParams, useSearchParams } from 'react-router-dom';
import { useAppSession } from '@/src/lib/session';
import { resolveWorkspaceEntry } from './progress';
import { LEGACY_WORKSPACE_PATHS } from './sections';

/**
 * /app and the pre-project-scoped /app/<section> URLs. Sends the user to their last
 * used configured project, or to the onboarding step that is still unfinished.
 * /app?org=<id> switches organization.
 */
export function WorkspaceEntry() {
  const { organizations, projects, preferences } = useAppSession();
  const [searchParams] = useSearchParams();
  const { legacySection } = useParams();
  const requestedOrgId = searchParams.get('org');
  const legacy = legacySection ? LEGACY_WORKSPACE_PATHS[legacySection] : undefined;

  const target = resolveWorkspaceEntry(
    { organizations, projects },
    {
      organizationId: requestedOrgId ?? preferences.activeOrgId,
      organizationExplicit: Boolean(requestedOrgId),
      // An explicit organization switch should not jump back to a project in another one.
      projectId: requestedOrgId ? null : preferences.activeProjectId,
      section: legacy?.section,
      settingsTab: legacy?.tab,
    },
  );
  return <Navigate to={target} replace />;
}
