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
};

export type { OrganizationRole } from './workspaceDataSchema';
