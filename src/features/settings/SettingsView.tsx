import type { ComponentType } from 'react';
import { Navigate, NavLink, useParams } from 'react-router-dom';
import { PageHeader } from '@/src/components/layout/PageHeader';
import { cn } from '@/src/lib/utils';
import { useWorkspace } from '@/src/features/workspace/ProjectWorkspace';
import {
  DEFAULT_SETTINGS_TAB,
  isSettingsTab,
  projectPath,
  SETTINGS_TABS,
  type SettingsTabId,
} from '@/src/features/workspace/sections';
import { AuditLogTab } from './tabs/AuditLogTab';
import { BillingTab } from './tabs/BillingTab';
import { BusinessContextTab } from './tabs/BusinessContextTab';
import { IntegrationsTab } from './tabs/IntegrationsTab';
import { OrganizationTab } from './tabs/OrganizationTab';
import { ProjectTab } from './tabs/ProjectTab';
import { TeamTab } from './tabs/TeamTab';

const TAB_COMPONENTS: Record<SettingsTabId, ComponentType> = {
  project: ProjectTab,
  'business-context': BusinessContextTab,
  'audit-log': AuditLogTab,
  organization: OrganizationTab,
  team: TeamTab,
  integrations: IntegrationsTab,
  billing: BillingTab,
};

const GROUPS = [
  { scope: 'project', label: 'Project' },
  { scope: 'organization', label: 'Organization' },
] as const;

export function SettingsView() {
  const { tab } = useParams();
  const { project } = useWorkspace();
  if (!isSettingsTab(tab)) {
    return <Navigate to={projectPath(project.id, 'settings', DEFAULT_SETTINGS_TAB)} replace />;
  }
  const Tab = TAB_COMPONENTS[tab];

  return (
    <div className="space-y-6">
      <PageHeader title="Settings" description={`Settings for ${project.name} and its organization.`} />
      <div className="grid gap-6 lg:grid-cols-[200px_minmax(0,1fr)]">
        <nav aria-label="Settings sections" className="flex gap-4 overflow-x-auto pb-1 lg:block lg:space-y-5 lg:overflow-visible">
          {GROUPS.map((group) => (
            <div key={group.scope} className="shrink-0">
              <div className="mb-1 px-2.5 text-[11px] font-medium uppercase tracking-wide text-[var(--text-muted)]">
                {group.label}
              </div>
              <ul className="flex gap-1 lg:block lg:space-y-0.5">
                {SETTINGS_TABS.filter((item) => item.scope === group.scope).map((item) => (
                  <li key={item.id}>
                    <NavLink
                      to={projectPath(project.id, 'settings', item.id)}
                      className={({ isActive }) =>
                        cn(
                          'block whitespace-nowrap rounded-[7px] px-2.5 py-1.5 text-[13px] font-medium transition-colors',
                          isActive
                            ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                            : 'text-[var(--text-secondary)] hover:bg-[var(--surface-subtle)] hover:text-[var(--text-primary)]'
                        )
                      }
                    >
                      {item.label}
                    </NavLink>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>
        <section aria-label={SETTINGS_TABS.find((item) => item.id === tab)?.label} className="min-w-0">
          <Tab />
        </section>
      </div>
    </div>
  );
}
