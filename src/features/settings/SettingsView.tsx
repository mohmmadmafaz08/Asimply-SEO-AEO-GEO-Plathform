import type { ComponentType } from 'react';
import { Navigate, useParams } from 'react-router-dom';
import { PageHeader } from '@/src/components/layout/PageHeader';
import { SectionTabs } from '@/src/components/layout/SectionTabs';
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

export function SettingsView() {
  const { tab } = useParams();
  const { project, organization } = useWorkspace();
  if (!isSettingsTab(tab)) {
    return <Navigate to={projectPath(project.id, 'settings', DEFAULT_SETTINGS_TAB)} replace />;
  }
  const Tab = TAB_COMPONENTS[tab];

  return (
    <div className="space-y-6">
      <PageHeader title="Settings" description={`${project.name} and its organization, ${organization.name}.`} />
      <SectionTabs
        label="Settings sections"
        activeId={tab}
        tabs={SETTINGS_TABS.map((item) => ({ id: item.id, label: item.label, href: projectPath(project.id, 'settings', item.id) }))}
      />
      <div className="max-w-3xl">
        <Tab />
      </div>
    </div>
  );
}
