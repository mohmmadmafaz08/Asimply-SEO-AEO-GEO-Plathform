export const WORKSPACE_SECTIONS = [
  { id: 'overview', label: 'Overview' },
  { id: 'audit', label: 'Website Audit' },
  { id: 'seo', label: 'SEO Intelligence' },
  { id: 'aeo', label: 'AEO Intelligence' },
  { id: 'geo', label: 'GEO Intelligence' },
  { id: 'ai-visibility', label: 'AI Visibility' },
  { id: 'competitors', label: 'Competitors' },
  { id: 'content', label: 'Content Intelligence' },
  { id: 'action-plan', label: 'Action Plan' },
  { id: 'reports', label: 'Reports' },
  { id: 'settings', label: 'Settings' },
] as const;

export type WorkspaceSectionId = (typeof WORKSPACE_SECTIONS)[number]['id'];

export const SETTINGS_TABS = [
  { id: 'project', label: 'Project', scope: 'project' },
  { id: 'business-context', label: 'Business context', scope: 'project' },
  { id: 'audit-log', label: 'Audit log', scope: 'project' },
  { id: 'organization', label: 'Organization', scope: 'organization' },
  { id: 'team', label: 'Team', scope: 'organization' },
  { id: 'integrations', label: 'Integrations', scope: 'organization' },
  { id: 'billing', label: 'Billing', scope: 'organization' },
] as const;

export type SettingsTabId = (typeof SETTINGS_TABS)[number]['id'];

export const DEFAULT_SECTION: WorkspaceSectionId = 'overview';
export const DEFAULT_SETTINGS_TAB: SettingsTabId = 'project';

export function isWorkspaceSection(value: string | undefined | null): value is WorkspaceSectionId {
  return WORKSPACE_SECTIONS.some((section) => section.id === value);
}

export function isSettingsTab(value: string | undefined | null): value is SettingsTabId {
  return SETTINGS_TABS.some((tab) => tab.id === value);
}

export function sectionLabel(id: WorkspaceSectionId): string {
  return WORKSPACE_SECTIONS.find((section) => section.id === id)?.label ?? id;
}

export function settingsTabLabel(id: SettingsTabId): string {
  return SETTINGS_TABS.find((tab) => tab.id === id)?.label ?? id;
}

export function projectPath(
  projectId: string,
  section: WorkspaceSectionId = DEFAULT_SECTION,
  settingsTab?: SettingsTabId,
): string {
  const base = `/app/p/${encodeURIComponent(projectId)}/${section}`;
  return section === 'settings' && settingsTab ? `${base}/${settingsTab}` : base;
}

/**
 * Reads the section (and settings tab) from a workspace pathname such as
 * /app/p/<id>/settings/team, so a project switch can keep the user on the same page.
 */
export function parseWorkspacePath(pathname: string): {
  projectId: string | null;
  section: WorkspaceSectionId | null;
  settingsTab: SettingsTabId | null;
  /** The segment after the section (a settings or audit tab), unvalidated. */
  subPath: string | null;
} {
  const match = /^\/app\/p\/([^/]+)(?:\/([^/]+))?(?:\/([^/]+))?/.exec(pathname);
  if (!match) return { projectId: null, section: null, settingsTab: null, subPath: null };
  const section = isWorkspaceSection(match[2]) ? match[2] : null;
  const settingsTab = section === 'settings' && isSettingsTab(match[3]) ? match[3] : null;
  return { projectId: decodeURIComponent(match[1]), section, settingsTab, subPath: match[3] ?? null };
}

/** Paths from before project-scoped URLs, mapped to their new section and settings tab. */
export const LEGACY_WORKSPACE_PATHS: Record<string, { section: WorkspaceSectionId; tab?: SettingsTabId }> = {
  overview: { section: 'overview' },
  projects: { section: 'settings', tab: 'project' },
  seo: { section: 'seo' },
  aeo: { section: 'aeo' },
  geo: { section: 'geo' },
  content: { section: 'content' },
  autopilot: { section: 'action-plan' },
  'audit-log': { section: 'settings', tab: 'audit-log' },
  competitors: { section: 'competitors' },
  analytics: { section: 'reports' },
  integrations: { section: 'settings', tab: 'integrations' },
  team: { section: 'settings', tab: 'team' },
  billing: { section: 'settings', tab: 'billing' },
  settings: { section: 'settings' },
};
