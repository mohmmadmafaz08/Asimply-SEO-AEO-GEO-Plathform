import type {
  ApiResult,
  ApprovalActionType,
  ApprovalPolicy,
  ContentAsset,
  ExecutionLog,
  OptimizationTask,
  TaskStatus,
} from '@/src/lib/types';
import { getDemoMode, loadClientState, updateClientState } from '@/src/lib/app-state';
import {
  DEMO_APPROVAL_POLICIES,
  DEMO_CONTENT_ASSETS,
  DEMO_EXECUTION_LOGS,
  DEMO_TASKS,
} from '@/src/mocks/demoData';
import { apiDelay, apiErr, ok } from './client';

export const autopilotApi = {
  // TODO: GET /api/projects/:projectId/autopilot/tasks
  async getTasks(projectId: string): Promise<ApiResult<OptimizationTask[]>> {
    await apiDelay(160);
    const state = loadClientState();
    const custom = state.customTasks.filter((t) => t.projectId === projectId);
    if (getDemoMode()) {
      const merged = [...custom, ...DEMO_TASKS].reduce<OptimizationTask[]>((acc, item) => {
        if (!acc.some((t) => t.id === item.id)) acc.push(item);
        return acc;
      }, []);
      return ok(merged);
    }
    return ok(custom);
  },

  // TODO: POST /api/projects/:projectId/autopilot/tasks (from SEO issue or AEO gap)
  async createTaskFromFinding(
    task: Omit<OptimizationTask, 'id' | 'createdAt' | 'updatedAt'>
  ): Promise<ApiResult<OptimizationTask>> {
    await apiDelay(160);
    const created: OptimizationTask = {
      ...task,
      id: `task_${Date.now()}`,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    updateClientState((prev) => ({
      ...prev,
      customTasks: [created, ...prev.customTasks],
    }));
    return ok(created);
  },

  // TODO: POST /api/projects/:projectId/autopilot/tasks/:taskId/approve
  async updateTaskStatus(
    taskId: string,
    status: TaskStatus,
    note?: string
  ): Promise<ApiResult<{ taskId: string; status: TaskStatus; note?: string }>> {
    await apiDelay(200);
    const state = loadClientState();
    const target = [...state.customTasks, ...(getDemoMode() ? DEMO_TASKS : [])].find(
      (t) => t.id === taskId
    );
    if (target?.neverAutomated && status === 'verified') {
      return apiErr(
        'NEVER_AUTOMATED',
        'Destructive deletion actions are never automated and cannot be executed by AI.',
        false
      );
    }
    updateClientState((prev) => {
      const exists = prev.customTasks.some((t) => t.id === taskId);
      const nextTasks = exists
        ? prev.customTasks.map((t) =>
            t.id === taskId
              ? {
                  ...t,
                  status,
                  verificationStatus: status === 'verified' ? ('verified' as const) : t.verificationStatus,
                  verificationNote: note ?? t.verificationNote,
                  updatedAt: new Date().toISOString(),
                }
              : t
          )
        : target
        ? [
            {
              ...target,
              status,
              verificationStatus: status === 'verified' ? ('verified' as const) : target.verificationStatus,
              verificationNote: note ?? target.verificationNote,
              updatedAt: new Date().toISOString(),
            },
            ...prev.customTasks,
          ]
        : prev.customTasks;
      return { ...prev, customTasks: nextTasks };
    });
    return ok({ taskId, status, note });
  },

  // TODO: PATCH /api/projects/:projectId/autopilot/tasks/:taskId { afterValue }
  async editTaskProposal(taskId: string, afterValue: string): Promise<ApiResult<{ taskId: string }>> {
    await apiDelay(150);
    const target = [...loadClientState().customTasks, ...(getDemoMode() ? DEMO_TASKS : [])].find(
      (t) => t.id === taskId
    );
    updateClientState((prev) => {
      const exists = prev.customTasks.some((t) => t.id === taskId);
      const nextTasks = exists
        ? prev.customTasks.map((t) =>
            t.id === taskId ? { ...t, afterValue, updatedAt: new Date().toISOString() } : t
          )
        : target
        ? [{ ...target, afterValue, updatedAt: new Date().toISOString() }, ...prev.customTasks]
        : prev.customTasks;
      return { ...prev, customTasks: nextTasks };
    });
    return ok({ taskId });
  },

  // TODO: POST /api/projects/:projectId/autopilot/tasks/:taskId/rollback
  async rollbackTask(taskId: string): Promise<ApiResult<{ taskId: string; rolledBack: boolean }>> {
    await apiDelay(260);
    return ok({ taskId, rolledBack: true });
  },

  // TODO: GET /api/projects/:projectId/autopilot/policies
  async getPolicies(): Promise<ApiResult<ApprovalPolicy[]>> {
    await apiDelay(120);
    const state = loadClientState();
    if (state.customPolicies) return ok(state.customPolicies);
    return ok(DEMO_APPROVAL_POLICIES);
  },

  // TODO: PATCH /api/projects/:projectId/autopilot/policies/:actionType
  async updatePolicy(
    actionType: ApprovalActionType,
    mode: ApprovalPolicy['mode']
  ): Promise<ApiResult<ApprovalPolicy[]>> {
    await apiDelay(150);
    const current = loadClientState().customPolicies ?? DEMO_APPROVAL_POLICIES;
    const target = current.find((p) => p.actionType === actionType);
    if (target?.locked) {
      return apiErr('POLICY_LOCKED', 'This safety policy is locked and cannot be modified.', false);
    }
    const updated = current.map((p) => (p.actionType === actionType ? { ...p, mode } : p));
    updateClientState((prev) => ({ ...prev, customPolicies: updated }));
    return ok(updated);
  },

  // TODO: GET /api/projects/:projectId/autopilot/logs
  async getExecutionLogs(projectId: string): Promise<ApiResult<ExecutionLog[]>> {
    await apiDelay(140);
    if (getDemoMode() && projectId) return ok(DEMO_EXECUTION_LOGS);
    return ok([]);
  },

  // TODO: GET /api/projects/:projectId/content
  async getContentAssets(projectId: string): Promise<ApiResult<ContentAsset[]>> {
    await apiDelay(140);
    const custom = loadClientState().customContent.filter((c) => c.projectId === projectId);
    if (getDemoMode()) {
      const merged = [...custom, ...DEMO_CONTENT_ASSETS].reduce<ContentAsset[]>((acc, item) => {
        if (!acc.some((c) => c.id === item.id)) acc.push(item);
        return acc;
      }, []);
      return ok(merged);
    }
    return ok(custom);
  },

  // TODO: POST /api/projects/:projectId/content
  async createContentAsset(
    projectId: string,
    payload: { title: string; targetKeywordOrQuestion: string; searchIntent: string; audience: string }
  ): Promise<ApiResult<ContentAsset>> {
    await apiDelay(180);
    const asset: ContentAsset = {
      id: `cnt_${Date.now()}`,
      projectId,
      title: payload.title.trim(),
      targetKeywordOrQuestion: payload.targetKeywordOrQuestion.trim(),
      searchIntent: payload.searchIntent.trim() || 'Informational',
      audience: payload.audience.trim() || 'Target buyers',
      status: 'draft',
      outline: ['Introduction & direct answer', 'Core considerations', 'Summary'],
      bodyMarkdown: `## ${payload.title.trim()}\n\nStart drafting structured, verifiable content here.`,
      internalLinkSuggestions: [],
      sources: [],
      recommendations: ['Keep the opening answer concise (40–60 words) for answer engines.'],
      agentSource: 'Content Agent',
      updatedAt: new Date().toISOString(),
    };
    updateClientState((prev) => ({
      ...prev,
      customContent: [asset, ...prev.customContent],
    }));
    return ok(asset);
  },

  // TODO: PATCH /api/projects/:projectId/content/:contentId
  async updateContentAsset(
    contentId: string,
    patch: Partial<ContentAsset>
  ): Promise<ApiResult<{ contentId: string }>> {
    await apiDelay(150);
    const existingDemo = getDemoMode()
      ? DEMO_CONTENT_ASSETS.find((c) => c.id === contentId)
      : undefined;
    updateClientState((prev) => {
      const exists = prev.customContent.some((c) => c.id === contentId);
      const next = exists
        ? prev.customContent.map((c) =>
            c.id === contentId ? { ...c, ...patch, updatedAt: new Date().toISOString() } : c
          )
        : existingDemo
        ? [{ ...existingDemo, ...patch, updatedAt: new Date().toISOString() }, ...prev.customContent]
        : prev.customContent;
      return { ...prev, customContent: next };
    });
    return ok({ contentId });
  },

  // TODO: POST /api/projects/:projectId/content/:contentId/publish-wordpress
  async publishToWordPress(contentId: string): Promise<ApiResult<{ publishedUrl: string }>> {
    await apiDelay(320);
    if (!getDemoMode()) {
      return apiErr(
        'WORDPRESS_NOT_CONNECTED',
        'Connect WordPress in Integrations before publishing directly.',
        false
      );
    }
    return ok({ publishedUrl: `https://acmecloud.in/blog/${contentId}` });
  },
};
