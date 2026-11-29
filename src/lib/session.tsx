import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import { useAuth, useUser } from '@clerk/react';
import { useQueryClient } from '@tanstack/react-query';
import type { Organization, Project, Role, UserProfile } from './types';
import {
  type ClientAppState,
  loadClientState,
  updateClientState,
} from './app-state';
import { authApi } from './api/authApi';
import {
  emptyWorkspaceSnapshot,
  type WorkspaceSnapshot,
} from './api/workspaceDataApi';
import { setClerkAccessTokenProvider } from './supabase/client';

type ClerkUser = NonNullable<ReturnType<typeof useUser>['user']>;

interface SessionContextValue {
  state: ClientAppState;
  demoMode: boolean;
  darkMode: boolean;
  isLoading: boolean;
  loadError: string | null;
  user: UserProfile | null;
  organizations: Organization[];
  activeOrg: Organization | null;
  projects: Project[];
  activeProject: Project | null;
  setDemoMode: (enabled: boolean) => void;
  setDarkMode: (enabled: boolean) => void;
  setActiveOrgId: (orgId: string) => void;
  setActiveProjectId: (projectId: string) => void;
  setUserRole: (role: Role) => void;
  refreshSession: () => Promise<WorkspaceSnapshot | null>;
}

const SessionContext = createContext<SessionContextValue | null>(null);

function mapClerkUser(user: ClerkUser): UserProfile | null {
  const email = user.primaryEmailAddress?.emailAddress;
  if (!email) return null;

  const fallbackName = email.split('@')[0].replace(/[._-]/g, ' ');
  return {
    id: user.id,
    email,
    fullName: user.fullName?.trim() || user.username?.trim() || fallbackName,
    emailVerified: user.primaryEmailAddress?.verification.status === 'verified',
    role: 'viewer',
    avatarUrl: user.imageUrl || undefined,
  };
}

export function SessionProvider({ children }: { children: React.ReactNode }) {
  const queryClient = useQueryClient();
  const { getToken, isLoaded: authLoaded, isSignedIn, userId } = useAuth();
  const { user: clerkUser, isLoaded: profileLoaded } = useUser();
  const [state, setState] = useState<ClientAppState>(() => loadClientState());
  const [workspace, setWorkspace] = useState<WorkspaceSnapshot>(emptyWorkspaceSnapshot);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const refreshGeneration = useRef(0);
  const activeSelection = useRef({
    organizationId: state.activeOrgId,
    projectId: state.activeProjectId,
  });

  useEffect(() => {
    setClerkAccessTokenProvider(getToken);
    return () => setClerkAccessTokenProvider(undefined);
  }, [getToken]);

  const refreshSession = useCallback(async (): Promise<WorkspaceSnapshot | null> => {
    const generation = ++refreshGeneration.current;
    if (loadClientState().demoMode) {
      setWorkspace(emptyWorkspaceSnapshot);
      setLoadError(null);
      setIsLoading(false);
      return null;
    }

    if (!authLoaded || !profileLoaded) {
      setIsLoading(true);
      return null;
    }

    if (!isSignedIn || !userId) {
      setWorkspace(emptyWorkspaceSnapshot);
      setLoadError(null);
      setIsLoading(false);
      queryClient.clear();
      return null;
    }

    if (!clerkUser || !mapClerkUser(clerkUser)) {
      setWorkspace(emptyWorkspaceSnapshot);
      setLoadError('The signed-in Clerk account needs a primary email address.');
      setIsLoading(false);
      return null;
    }

    setIsLoading(true);
    const result = await authApi.loadCurrentWorkspace(userId);
    if (generation !== refreshGeneration.current) return null;
    if (!result.ok || !result.data) {
      setWorkspace(emptyWorkspaceSnapshot);
      setLoadError(result.error?.message ?? 'Could not load the signed-in workspace.');
      setIsLoading(false);
      return null;
    }

    setWorkspace(result.data);
    setLoadError(null);
    const organizations = result.data.organizations;
    const activeOrgId = organizations.some(
      (organization) => organization.id === activeSelection.current.organizationId
    )
      ? activeSelection.current.organizationId
      : organizations[0]?.id ?? null;
    const eligibleProjects = result.data.projects.filter(
      (project) => project.organizationId === activeOrgId && !project.archived
    );
    const activeProjectId = eligibleProjects.some(
      (project) => project.id === activeSelection.current.projectId
    )
      ? activeSelection.current.projectId
      : eligibleProjects[0]?.id ?? null;
    activeSelection.current = { organizationId: activeOrgId, projectId: activeProjectId };
    updateClientState((previous) => ({
      ...previous,
      activeOrgId,
      activeProjectId,
    }));
    setIsLoading(false);
    queryClient.invalidateQueries();
    return result.data;
  }, [
    authLoaded,
    clerkUser,
    isSignedIn,
    profileLoaded,
    queryClient,
    userId,
  ]);

  useEffect(() => {
    const onStateChange = () => {
      setState(loadClientState());
    };
    window.addEventListener('searchos-state-changed', onStateChange);
    return () => window.removeEventListener('searchos-state-changed', onStateChange);
  }, []);

  useEffect(() => {
    activeSelection.current = {
      organizationId: state.activeOrgId,
      projectId: state.activeProjectId,
    };
  }, [state.activeOrgId, state.activeProjectId]);

  useEffect(() => {
    const root = document.documentElement;
    if (state.darkMode) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [state.darkMode]);

  useEffect(() => {
    if (authLoaded && profileLoaded) void refreshSession();
  }, [authLoaded, profileLoaded, refreshSession]);

  const demoSeed = authApi.getDemoSeed();
  const demoMode = state.demoMode;
  const organizations = demoMode
    ? state.organizations.length
      ? state.organizations
      : demoSeed.orgs
    : workspace.organizations;
  const activeOrg =
    organizations.find((organization) => organization.id === state.activeOrgId) ??
    organizations[0] ??
    null;
  const projects = demoMode
    ? state.projects.length
      ? state.projects
      : demoSeed.projects
    : workspace.projects.filter((project) => !project.archived);
  const activeProject =
    projects.find(
      (project) =>
        project.id === state.activeProjectId &&
        (demoMode || project.organizationId === activeOrg?.id)
    ) ??
    projects.find((project) => demoMode || project.organizationId === activeOrg?.id) ??
    null;
  const baseUser = clerkUser ? mapClerkUser(clerkUser) : null;
  const user = demoMode
    ? state.user ?? demoSeed.user
    : baseUser
      ? {
          ...baseUser,
          role: activeOrg
            ? workspace.organizationRoles[activeOrg.id] ?? 'viewer'
            : 'viewer',
        }
      : null;

  const setDemoMode = (enabled: boolean) => {
    updateClientState((previous) =>
      enabled
        ? {
            ...previous,
            demoMode: true,
            user: demoSeed.user,
            organizations: demoSeed.orgs,
            activeOrgId: demoSeed.orgs[0]?.id ?? null,
            projects: demoSeed.projects,
            activeProjectId: demoSeed.projects[0]?.id ?? null,
          }
        : {
            ...previous,
            demoMode: false,
            user: null,
            organizations: [],
            projects: [],
            activeProjectId: null,
          }
    );
    void refreshSession();
    queryClient.invalidateQueries();
  };

  const setDarkMode = (enabled: boolean) => {
    updateClientState((previous) => ({ ...previous, darkMode: enabled }));
  };

  const setActiveOrgId = (orgId: string) => {
    const nextProject = projects.find(
      (project) => project.organizationId === orgId && !project.archived
    );
    activeSelection.current = { organizationId: orgId, projectId: nextProject?.id ?? null };
    updateClientState((previous) => ({
      ...previous,
      activeOrgId: orgId,
      activeProjectId: nextProject?.id ?? null,
    }));
    queryClient.invalidateQueries();
  };

  const setActiveProjectId = (projectId: string) => {
    activeSelection.current = {
      organizationId: state.activeOrgId,
      projectId,
    };
    updateClientState((previous) => ({ ...previous, activeProjectId: projectId }));
    queryClient.invalidateQueries();
  };

  const setUserRole = (role: Role) => {
    if (!demoMode) return;
    updateClientState((previous) =>
      previous.user ? { ...previous, user: { ...previous.user, role } } : previous
    );
  };

  return (
    <SessionContext.Provider
      value={{
        state,
        demoMode,
        darkMode: state.darkMode,
        isLoading,
        loadError,
        user,
        organizations,
        activeOrg,
        projects,
        activeProject,
        setDemoMode,
        setDarkMode,
        setActiveOrgId,
        setActiveProjectId,
        setUserRole,
        refreshSession,
      }}
    >
      {children}
    </SessionContext.Provider>
  );
}

export function useAppSession(): SessionContextValue {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error('useAppSession must be used within SessionProvider');
  return ctx;
}
