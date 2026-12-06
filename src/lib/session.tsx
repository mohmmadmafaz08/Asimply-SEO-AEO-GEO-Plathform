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
import type { Organization, Project, UserProfile } from './types';
import {
  CLIENT_STATE_EVENT,
  type ClientAppState,
  loadClientState,
  updateClientState,
} from './app-state';
import { authApi } from './api/authApi';
import { queryKeys } from './api/queryKeys';
import {
  emptyWorkspaceSnapshot,
  type OrganizationRole,
  type WorkspaceSnapshot,
} from './api/workspaceDataApi';
import { setClerkAccessTokenProvider } from './supabase/client';

type ClerkUser = NonNullable<ReturnType<typeof useUser>['user']>;

interface SessionContextValue {
  darkMode: boolean;
  isLoading: boolean;
  isSignedIn: boolean;
  loadError: string | null;
  user: UserProfile | null;
  organizations: Organization[];
  activeOrg: Organization | null;
  /** Non-archived projects in every organization the user belongs to. */
  projects: Project[];
  activeProject: Project | null;
  organizationRoles: Record<string, OrganizationRole>;
  preferences: Pick<ClientAppState, 'activeOrgId' | 'activeProjectId'>;
  setDarkMode: (enabled: boolean) => void;
  /** Remembers the organization (and optionally project) as the user's last selection. */
  rememberSelection: (organizationId: string, projectId?: string | null) => void;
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
  const loadedUserId = useRef<string | null>(null);

  useEffect(() => {
    setClerkAccessTokenProvider(getToken);
    return () => setClerkAccessTokenProvider(undefined);
  }, [getToken]);

  const refreshSession = useCallback(async (): Promise<WorkspaceSnapshot | null> => {
    const generation = ++refreshGeneration.current;
    if (!authLoaded || !profileLoaded) {
      setIsLoading(true);
      return null;
    }
    if (!isSignedIn || !userId) {
      loadedUserId.current = null;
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

    // A different account signed in without a sign-out in between (session switching): nothing
    // cached for the previous user may be shown to this one.
    if (loadedUserId.current !== null && loadedUserId.current !== userId) queryClient.clear();
    // Only the first load for a user blocks the UI. Later refreshes (after a save) keep the
    // current workspace mounted and swap in the new snapshot when it arrives.
    if (loadedUserId.current !== userId) setIsLoading(true);
    const result = await authApi.loadCurrentWorkspace(userId);
    if (generation !== refreshGeneration.current) return null;
    if (!result.ok || !result.data) {
      if (loadedUserId.current !== userId) {
        setWorkspace(emptyWorkspaceSnapshot);
        setLoadError(result.error?.message ?? 'Could not load the signed-in workspace.');
      }
      setIsLoading(false);
      return null;
    }
    loadedUserId.current = userId;
    setWorkspace(result.data);
    setLoadError(null);
    setIsLoading(false);
    return result.data;
  }, [authLoaded, clerkUser, isSignedIn, profileLoaded, queryClient, userId]);

  useEffect(() => {
    const onStateChange = () => setState(loadClientState());
    window.addEventListener(CLIENT_STATE_EVENT, onStateChange);
    return () => window.removeEventListener(CLIENT_STATE_EVENT, onStateChange);
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', state.darkMode);
  }, [state.darkMode]);

  useEffect(() => {
    if (authLoaded && profileLoaded) void refreshSession();
  }, [authLoaded, profileLoaded, refreshSession]);

  const organizations = workspace.organizations;
  const projects = workspace.projects.filter((project) => !project.archived);
  const activeOrg =
    organizations.find((organization) => organization.id === state.activeOrgId) ??
    organizations[0] ??
    null;
  const activeProject =
    projects.find(
      (project) => project.id === state.activeProjectId && project.organizationId === activeOrg?.id,
    ) ?? null;
  // Audit results of finished runs are cached without expiry. When the active organization changes,
  // drop them, so results read under one organization context (or a membership since revoked) are
  // re-read under the current one instead of being served from the cache.
  const activeOrgId = activeOrg?.id ?? null;
  const previousOrgId = useRef(activeOrgId);
  useEffect(() => {
    if (previousOrgId.current !== activeOrgId) {
      queryClient.removeQueries({ queryKey: queryKeys.audit() });
      queryClient.removeQueries({ queryKey: queryKeys.seo() });
    }
    previousOrgId.current = activeOrgId;
  }, [activeOrgId, queryClient]);

  const baseUser = clerkUser ? mapClerkUser(clerkUser) : null;
  const user = baseUser
    ? { ...baseUser, role: activeOrg ? workspace.organizationRoles[activeOrg.id] ?? 'viewer' : 'viewer' }
    : null;

  const setDarkMode = useCallback((enabled: boolean) => {
    updateClientState((previous) => ({ ...previous, darkMode: enabled }));
  }, []);

  const rememberSelection = useCallback((organizationId: string, projectId: string | null = null) => {
    const current = loadClientState();
    if (current.activeOrgId === organizationId && current.activeProjectId === projectId) return;
    updateClientState((previous) => ({
      ...previous,
      activeOrgId: organizationId,
      activeProjectId: projectId,
    }));
  }, []);

  return (
    <SessionContext.Provider
      value={{
        darkMode: state.darkMode,
        isLoading,
        isSignedIn: Boolean(isSignedIn),
        loadError,
        user,
        organizations,
        activeOrg,
        projects,
        activeProject,
        organizationRoles: workspace.organizationRoles,
        preferences: { activeOrgId: state.activeOrgId, activeProjectId: state.activeProjectId },
        setDarkMode,
        rememberSelection,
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
