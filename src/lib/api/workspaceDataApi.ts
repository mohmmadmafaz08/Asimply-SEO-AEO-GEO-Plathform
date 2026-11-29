import { DEMO_ORGS, DEMO_PROJECTS, DEMO_USER } from '@/src/mocks/demoData';
import { createOrganization, updateOrganization } from './organizationApi';
import * as projectApi from './projectApi';
import {
  emptyWorkspaceSnapshot,
  loadCurrentWorkspace,
  type WorkspaceSnapshot,
} from './workspaceSnapshotApi';

export { emptyWorkspaceSnapshot, type WorkspaceSnapshot };

export const workspaceDataApi = {
  loadCurrentWorkspace,
  createOrganization,
  updateOrganization,
  ...projectApi,
  getDemoSeed() {
    return { user: DEMO_USER, orgs: DEMO_ORGS, projects: DEMO_PROJECTS };
  },
};

export type { OrganizationRole } from './workspaceDataSchema';
