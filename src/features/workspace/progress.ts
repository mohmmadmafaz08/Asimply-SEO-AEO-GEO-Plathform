import type { Organization, Project } from '@/src/lib/types';
import {
  DEFAULT_SECTION,
  projectPath,
  type SettingsTabId,
  type WorkspaceSectionId,
} from './sections';

export type OnboardingStep = 'organization' | 'website' | 'verify' | 'context';

type ProjectProgress = Pick<Project, 'verificationStatus' | 'verifiedAt' | 'hasBusinessContext' | 'archived'>;

/**
 * The next unfinished setup step for a project, derived only from persisted state,
 * or null when the project is fully configured for the workspace.
 */
export function nextProjectStep(project: ProjectProgress): 'verify' | 'context' | null {
  if (project.verificationStatus !== 'verified' || !project.verifiedAt) return 'verify';
  if (!project.hasBusinessContext) return 'context';
  return null;
}

export function isProjectConfigured(project: ProjectProgress): boolean {
  return !project.archived && nextProjectStep(project) === null;
}

export type WorkspaceSnapshotInput = {
  organizations: Pick<Organization, 'id'>[];
  projects: (ProjectProgress & Pick<Project, 'id' | 'organizationId'>)[];
};

export type EntryPreferences = {
  organizationId?: string | null;
  /** True when the user just chose the organization, rather than it being remembered. */
  organizationExplicit?: boolean;
  projectId?: string | null;
  section?: WorkspaceSectionId;
  settingsTab?: SettingsTabId;
};

export function onboardingPath(params: {
  mode?: 'new-organization' | 'new-project';
  organizationId?: string;
  projectId?: string;
} = {}): string {
  const query = new URLSearchParams();
  if (params.mode) query.set('mode', params.mode);
  if (params.organizationId) query.set('org', params.organizationId);
  if (params.projectId) query.set('project', params.projectId);
  const search = query.toString();
  return search ? `/onboarding?${search}` : '/onboarding';
}

/**
 * Where a signed-in user should land when opening the app. Prefers the last used
 * project, then a configured project in the preferred organization, then any
 * configured project, and only then sends the user to finish setup.
 */
export function resolveWorkspaceEntry(
  snapshot: WorkspaceSnapshotInput,
  preferences: EntryPreferences = {},
): string {
  if (snapshot.organizations.length === 0) return onboardingPath();

  const organizationIds = new Set(snapshot.organizations.map((organization) => organization.id));
  const preferredOrgId = preferences.organizationId && organizationIds.has(preferences.organizationId)
    ? preferences.organizationId
    : snapshot.organizations[0].id;
  const active = snapshot.projects.filter(
    (project) => !project.archived && organizationIds.has(project.organizationId),
  );
  const toWorkspace = (projectId: string) =>
    projectPath(projectId, preferences.section ?? DEFAULT_SECTION, preferences.settingsTab);

  const preferred = active.find((project) => project.id === preferences.projectId);
  if (preferred && (!preferences.organizationId || preferred.organizationId === preferredOrgId)) {
    return isProjectConfigured(preferred) ? toWorkspace(preferred.id) : onboardingPath({ projectId: preferred.id });
  }

  const inOrg = active.filter((project) => project.organizationId === preferredOrgId);
  const configuredInOrg = inOrg.find(isProjectConfigured);
  if (configuredInOrg) return toWorkspace(configuredInOrg.id);
  if (inOrg[0]) return onboardingPath({ projectId: inOrg[0].id });

  // An explicitly chosen organization with no projects: start a project there.
  if (preferences.organizationExplicit && preferences.organizationId === preferredOrgId) {
    return onboardingPath({ mode: 'new-project', organizationId: preferredOrgId });
  }
  const configuredAnywhere = active.find(isProjectConfigured);
  if (configuredAnywhere) return toWorkspace(configuredAnywhere.id);
  if (active[0]) return onboardingPath({ projectId: active[0].id });
  return onboardingPath({ mode: 'new-project', organizationId: preferredOrgId });
}

export type OnboardingRequest = {
  mode: string | null;
  organizationId: string | null;
  projectId: string | null;
};

export type OnboardingView =
  | { kind: 'step'; step: OnboardingStep; organizationId: string | null; projectId: string | null }
  | { kind: 'redirect'; to: string };

/** Decides which onboarding step to show, or where to send the user instead. */
export function resolveOnboardingView(
  snapshot: WorkspaceSnapshotInput,
  request: OnboardingRequest,
): OnboardingView {
  const organizationIds = new Set(snapshot.organizations.map((organization) => organization.id));
  if (snapshot.organizations.length === 0 || request.mode === 'new-organization') {
    return { kind: 'step', step: 'organization', organizationId: null, projectId: null };
  }
  const organizationId = request.organizationId && organizationIds.has(request.organizationId)
    ? request.organizationId
    : snapshot.organizations[0].id;

  if (request.mode === 'new-project') {
    return { kind: 'step', step: 'website', organizationId, projectId: null };
  }

  if (request.projectId) {
    const project = snapshot.projects.find(
      (candidate) => candidate.id === request.projectId && !candidate.archived,
    );
    if (!project) return { kind: 'redirect', to: '/app' };
    const step = nextProjectStep(project);
    return step
      ? { kind: 'step', step, organizationId: project.organizationId, projectId: project.id }
      : { kind: 'redirect', to: projectPath(project.id) };
  }

  const entry = resolveWorkspaceEntry(snapshot, {
    organizationId: request.organizationId,
    organizationExplicit: Boolean(request.organizationId),
  });
  return entry.startsWith('/onboarding')
    ? resolveOnboardingView(snapshot, parseOnboardingQuery(entry))
    : { kind: 'redirect', to: entry };
}

function parseOnboardingQuery(path: string): OnboardingRequest {
  const query = new URLSearchParams(path.split('?')[1] ?? '');
  return { mode: query.get('mode'), organizationId: query.get('org'), projectId: query.get('project') };
}
