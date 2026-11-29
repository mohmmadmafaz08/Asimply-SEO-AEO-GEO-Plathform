import type {
  AnalyticsReport,
  ApiResult,
  Competitor,
  Integration,
  IntegrationProvider,
  Notification,
  PlatformAdminSummary,
  Subscription,
  TeamInvite,
  TeamMember,
} from '@/src/lib/types';
import {
  getDefaultIntegrationsForProject,
  getDemoMode,
  loadClientState,
  updateClientState,
} from '@/src/lib/app-state';
import {
  DEMO_ADMIN_SUMMARY,
  DEMO_COMPETITORS,
  DEMO_INTEGRATIONS,
  DEMO_NOTIFICATIONS,
  DEMO_REPORTS,
  DEMO_SUBSCRIPTION,
  DEMO_TEAM_INVITES,
  DEMO_TEAM_MEMBERS,
} from '@/src/mocks/demoData';
import { apiDelay, apiErr, ok } from './client';

export const integrationsApi = {
  // TODO: GET /api/projects/:projectId/integrations
  async list(projectId: string): Promise<ApiResult<Integration[]>> {
    await apiDelay(140);
    const state = loadClientState();
    const base = getDemoMode()
      ? DEMO_INTEGRATIONS
      : getDefaultIntegrationsForProject(projectId);
    const hydrated = base.map((item) => {
      const override = state.customIntegrations[`${projectId}:${item.provider}`];
      return override ? { ...item, ...override } : item;
    });
    return ok(hydrated);
  },

  // TODO: POST /api/projects/:projectId/integrations/:provider/connect
  async connect(
    projectId: string,
    provider: IntegrationProvider,
    credentials?: Record<string, string>
  ): Promise<ApiResult<Integration>> {
    await apiDelay(300);
    if (provider === 'wordpress') {
      if (!credentials?.siteUrl || !credentials?.username || !credentials?.applicationPassword) {
        return apiErr(
          'INVALID_WP_CREDENTIALS',
          'Site URL, WordPress username, and Application Password are required.',
          false
        );
      }
    }
    const patch: Partial<Integration> = {
      status: 'connected',
      lastSyncAt: new Date().toISOString(),
      lastError: null,
      configSummary: credentials
        ? Object.fromEntries(
            Object.entries(credentials)
              .filter(([k]) => !k.toLowerCase().includes('password') && !k.toLowerCase().includes('secret'))
              .map(([k, v]) => [k, v])
          )
        : undefined,
    };
    updateClientState((prev) => ({
      ...prev,
      customIntegrations: {
        ...prev.customIntegrations,
        [`${projectId}:${provider}`]: patch,
      },
    }));
    const list = await integrationsApi.list(projectId);
    const updated = list.data?.find((i) => i.provider === provider);
    if (!updated) return apiErr('NOT_FOUND', 'Integration not found.', false);
    return ok(updated);
  },

  // TODO: POST /api/projects/:projectId/integrations/wordpress/test
  async testWordPressConnection(payload: {
    siteUrl: string;
    username: string;
    applicationPassword: string;
  }): Promise<ApiResult<{ reachable: boolean; siteName: string }>> {
    await apiDelay(350);
    if (!payload.siteUrl.startsWith('http') || payload.applicationPassword.trim().length < 8) {
      return apiErr(
        'WP_CONNECTION_FAILED',
        'Could not authenticate against /wp-json/wp/v2/users/me. Check Application Password and REST API access.',
        true
      );
    }
    return ok({ reachable: true, siteName: new URL(payload.siteUrl).hostname });
  },

  // TODO: POST /api/projects/:projectId/integrations/:provider/disconnect
  async disconnect(projectId: string, provider: IntegrationProvider): Promise<ApiResult<{ disconnected: boolean }>> {
    await apiDelay(160);
    updateClientState((prev) => ({
      ...prev,
      customIntegrations: {
        ...prev.customIntegrations,
        [`${projectId}:${provider}`]: {
          status: 'not_connected',
          lastSyncAt: null,
          lastError: null,
          configSummary: undefined,
        },
      },
    }));
    return ok({ disconnected: true });
  },
};

export const competitorsApi = {
  // TODO: GET /api/projects/:projectId/competitors
  async list(projectId: string): Promise<ApiResult<Competitor[]>> {
    await apiDelay(140);
    const custom = loadClientState().customCompetitors.filter((c) => c.projectId === projectId);
    if (getDemoMode()) return ok([...custom, ...DEMO_COMPETITORS]);
    return ok(custom);
  },

  // TODO: POST /api/projects/:projectId/competitors
  async add(
    projectId: string,
    payload: { name: string; domain: string }
  ): Promise<ApiResult<Competitor>> {
    await apiDelay(160);
    const competitor: Competitor = {
      id: `comp_${Date.now()}`,
      projectId,
      name: payload.name.trim(),
      domain: payload.domain.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, ''),
      source: 'manual',
      seoVisibilityEstimate: null,
      keywordOverlapCount: null,
      contentGapsCount: null,
      keyTopics: [],
      aiMentionShareEstimate: null,
      aiCitationsCount: null,
      topReferencedSources: [],
    };
    updateClientState((prev) => ({
      ...prev,
      customCompetitors: [competitor, ...prev.customCompetitors],
    }));
    return ok(competitor);
  },
};

export const analyticsApi = {
  // TODO: GET /api/projects/:projectId/analytics/reports?from=&to=
  async getReports(projectId: string): Promise<ApiResult<AnalyticsReport[]>> {
    await apiDelay(150);
    if (getDemoMode() && projectId) return ok(DEMO_REPORTS);
    return ok([]);
  },

  // TODO: POST /api/projects/:projectId/analytics/reports/:reportId/export-pdf
  async exportReportPdf(reportId: string): Promise<ApiResult<{ queued: boolean; reportId: string }>> {
    await apiDelay(200);
    // TODO: Wire to server-side PDF generator endpoint
    return ok({ queued: true, reportId });
  },
};

export const teamApi = {
  // TODO: GET /api/organizations/:orgId/team
  async list(organizationId: string): Promise<ApiResult<{ members: TeamMember[]; invites: TeamInvite[] }>> {
    await apiDelay(140);
    const state = loadClientState();
    if (getDemoMode()) {
      return ok({ members: DEMO_TEAM_MEMBERS, invites: DEMO_TEAM_INVITES });
    }
    return ok({
      members: state.customTeamMembers.filter((m) => m.organizationId === organizationId),
      invites: state.customTeamInvites.filter((i) => i.organizationId === organizationId),
    });
  },

  // TODO: POST /api/organizations/:orgId/team/invites
  async inviteMember(
    organizationId: string,
    payload: { email: string; role: TeamInvite['role'] }
  ): Promise<ApiResult<TeamInvite>> {
    await apiDelay(180);
    const invite: TeamInvite = {
      id: `inv_${Date.now()}`,
      organizationId,
      email: payload.email.trim().toLowerCase(),
      role: payload.role,
      sentAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 7 * 86400 * 1000).toISOString(),
    };
    updateClientState((prev) => ({
      ...prev,
      customTeamInvites: [invite, ...prev.customTeamInvites],
    }));
    return ok(invite);
  },

  // TODO: DELETE /api/organizations/:orgId/team/members/:memberId
  async removeMember(memberId: string): Promise<ApiResult<{ removed: boolean }>> {
    await apiDelay(150);
    updateClientState((prev) => ({
      ...prev,
      customTeamMembers: prev.customTeamMembers.filter((m) => m.id !== memberId),
    }));
    return ok({ removed: true });
  },
};

export const billingApi = {
  // TODO: GET /api/organizations/:orgId/billing
  async getSubscription(organizationId: string): Promise<ApiResult<Subscription>> {
    await apiDelay(140);
    if (getDemoMode()) return ok(DEMO_SUBSCRIPTION);
    const state = loadClientState();
    const org = state.organizations.find((o) => o.id === organizationId);
    const projectsCount = state.projects.filter((p) => p.organizationId === organizationId && !p.archived).length;
    const membersCount = Math.max(
      1,
      state.customTeamMembers.filter((m) => m.organizationId === organizationId).length
    );
    return ok({
      organizationId,
      planId: org?.planId ?? 'starter',
      status: 'active',
      currentPeriodEnd: new Date(Date.now() + 30 * 86400 * 1000).toISOString(),
      paymentMethodSummary: null,
      usage: {
        websitesUsed: projectsCount,
        pagesCrawledThisMonth: 0,
        aiVisibilityChecksUsed: 0,
        optimizationTasksUsed: state.customTasks.length,
        teamMembersUsed: membersCount,
      },
      invoices: [],
    });
  },

  // TODO: POST /api/organizations/:orgId/billing/upgrade { planId } (Razorpay checkout session)
  async upgradePlan(
    organizationId: string,
    planId: Subscription['planId']
  ): Promise<ApiResult<{ planId: Subscription['planId'] }>> {
    await apiDelay(220);
    updateClientState((prev) => ({
      ...prev,
      organizations: prev.organizations.map((o) =>
        o.id === organizationId ? { ...o, planId } : o
      ),
    }));
    return ok({ planId });
  },
};

export const notificationsApi = {
  // TODO: GET /api/notifications
  async list(): Promise<ApiResult<Notification[]>> {
    await apiDelay(100);
    const state = loadClientState();
    if (!getDemoMode()) return ok([]);
    return ok(
      DEMO_NOTIFICATIONS.map((n) => ({
        ...n,
        read: state.customNotificationsRead[n.id] ?? n.read,
      }))
    );
  },

  // TODO: POST /api/notifications/mark-all-read
  async markAllRead(): Promise<ApiResult<{ updated: boolean }>> {
    await apiDelay(100);
    updateClientState((prev) => ({
      ...prev,
      customNotificationsRead: Object.fromEntries(DEMO_NOTIFICATIONS.map((n) => [n.id, true])),
    }));
    return ok({ updated: true });
  },
};

export const adminApi = {
  // TODO: GET /api/admin/summary (requires platform_admin role)
  async getSummary(): Promise<ApiResult<PlatformAdminSummary>> {
    await apiDelay(160);
    if (getDemoMode()) return ok(DEMO_ADMIN_SUMMARY);
    return ok({
      users: [],
      organizations: [],
      backgroundJobs: [],
      systemErrors: [],
      platformActivity: [],
    });
  },
};
