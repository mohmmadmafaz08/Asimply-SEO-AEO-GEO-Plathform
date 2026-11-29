import {
  parseWorkspacePath,
  projectPath,
  sectionLabel,
  settingsTabLabel,
} from './sections';

export type Crumb = { label: string; to?: string };

export function buildBreadcrumbs(
  pathname: string,
  context: { organizationName: string; project: { id: string; name: string } },
): Crumb[] {
  const { section, settingsTab } = parseWorkspacePath(pathname);
  const crumbs: Crumb[] = [
    { label: context.organizationName },
    { label: context.project.name, to: projectPath(context.project.id) },
  ];
  if (section && section !== 'overview') {
    crumbs.push({ label: sectionLabel(section), to: projectPath(context.project.id, section) });
  } else {
    crumbs.push({ label: sectionLabel('overview') });
  }
  if (section === 'settings' && settingsTab) {
    crumbs.push({ label: settingsTabLabel(settingsTab) });
  }
  return crumbs;
}
