import type {
  AeoQuestion,
  AiPrompt,
  ApprovalPolicy,
  BusinessFact,
  Competitor,
  ContentAsset,
  FaqOpportunity,
  Integration,
  Keyword,
  Notification,
  OptimizationTask,
  Organization,
  Project,
  Role,
  SeoIssue,
  TeamInvite,
  TeamMember,
  UserProfile,
} from './types';

const STORAGE_KEY = 'searchos_client_state_v1';

export interface ClientAppState {
  demoMode: boolean;
  darkMode: boolean;
  user: UserProfile | null;
  organizations: Organization[];
  activeOrgId: string | null;
  projects: Project[];
  activeProjectId: string | null;
  // User-created entities in real-empty workspace mode (persisted locally until backend wired)
  customIssuesStatus: Record<string, SeoIssue['status']>;
  customKeywords: Keyword[];
  customBusinessFacts: BusinessFact[];
  customFaqs: FaqOpportunity[];
  customPrompts: AiPrompt[];
  customCompetitors: Competitor[];
  customContent: ContentAsset[];
  customTasks: OptimizationTask[];
  customPolicies: ApprovalPolicy[] | null;
  customIntegrations: Record<string, Partial<Integration>>;
  customTeamMembers: TeamMember[];
  customTeamInvites: TeamInvite[];
  customNotificationsRead: Record<string, boolean>;
  customAeoQuestions: AeoQuestion[];
}

const DEFAULT_POLICIES: ApprovalPolicy[] = [
  {
    actionType: 'crawl_analysis',
    label: 'Crawling & technical analysis',
    description: 'Crawl verified domains and run diagnostic checks.',
    mode: 'automatic',
    locked: true,
  },
  {
    actionType: 'recommendations_drafts',
    label: 'Recommendations & content drafts',
    description: 'Generate optimization proposals and draft briefs without editing live pages.',
    mode: 'automatic',
    locked: true,
  },
  {
    actionType: 'low_risk_metadata',
    label: 'Low-risk metadata improvements',
    description: 'Apply missing meta descriptions or image alt text via connected CMS.',
    mode: 'requires_approval',
    locked: false,
  },
  {
    actionType: 'internal_links',
    label: 'Internal link updates',
    description: 'Insert contextual internal links across existing articles.',
    mode: 'requires_approval',
    locked: false,
    validateBeforeExecution: true,
  },
  {
    actionType: 'new_article_publish',
    label: 'New article publishing',
    description: 'Publish approved Content Studio drafts to WordPress.',
    mode: 'requires_approval',
    locked: false,
  },
  {
    actionType: 'major_rewrite',
    label: 'Major content rewrites',
    description: 'Substantial edits to existing page copy or headings.',
    mode: 'requires_approval',
    locked: true,
  },
  {
    actionType: 'canonical_robots_indexing',
    label: 'Canonical, robots.txt & indexing rules',
    description: 'Changes affecting crawlability, directives, or canonical tags.',
    mode: 'requires_approval',
    locked: true,
  },
  {
    actionType: 'content_deletion',
    label: 'Page or content deletion',
    description: 'Deleting live URLs or media assets is never automated.',
    mode: 'never_automated',
    locked: true,
  },
];

export const DEFAULT_STATE: ClientAppState = {
  demoMode: false, // NON-NEGOTIABLE: OFF by default
  darkMode: false,
  user: null,
  organizations: [],
  activeOrgId: null,
  projects: [],
  activeProjectId: null,
  customIssuesStatus: {},
  customKeywords: [],
  customBusinessFacts: [],
  customFaqs: [],
  customPrompts: [],
  customCompetitors: [],
  customContent: [],
  customTasks: [],
  customPolicies: DEFAULT_POLICIES,
  customIntegrations: {},
  customTeamMembers: [],
  customTeamInvites: [],
  customNotificationsRead: {},
  customAeoQuestions: [],
};

export function loadClientState(): ClientAppState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_STATE };
    const parsed = JSON.parse(raw) as Partial<ClientAppState>;
    return {
      ...DEFAULT_STATE,
      ...parsed,
      customPolicies: parsed.customPolicies ?? DEFAULT_POLICIES,
      ...(parsed.demoMode
        ? {}
        : {
            user: null,
            organizations: [],
            projects: [],
          }),
    };
  } catch {
    return { ...DEFAULT_STATE };
  }
}

export function saveClientState(next: ClientAppState): void {
  try {
    const persistedState = next.demoMode
      ? next
      : {
          ...next,
          user: null,
          organizations: [],
          projects: [],
        };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(persistedState));
  } catch {
    // Ignore storage quota errors in sandboxed frames
  }
}

export function updateClientState(updater: (prev: ClientAppState) => ClientAppState): ClientAppState {
  const current = loadClientState();
  const next = updater(current);
  saveClientState(next);
  window.dispatchEvent(new CustomEvent('searchos-state-changed', { detail: next }));
  return next;
}

export function getDemoMode(): boolean {
  return loadClientState().demoMode;
}

export function setRoleOverride(role: Role): void {
  updateClientState((prev) =>
    prev.user ? { ...prev, user: { ...prev.user, role } } : prev
  );
}

export function getDefaultIntegrationsForProject(projectId: string): Integration[] {
  const state = loadClientState();
  const base: Integration[] = [
    {
      id: 'int_gsc',
      projectId,
      provider: 'google_search_console',
      name: 'Google Search Console',
      category: 'search_analytics',
      status: 'not_connected',
      permissionsRequested: ['Read search analytics', 'Read sitemaps & indexing status'],
      lastSyncAt: null,
      lastError: null,
    },
    {
      id: 'int_ga4',
      projectId,
      provider: 'ga4',
      name: 'Google Analytics 4',
      category: 'search_analytics',
      status: 'not_connected',
      permissionsRequested: ['Read organic landing page sessions & conversions'],
      lastSyncAt: null,
      lastError: null,
    },
    {
      id: 'int_bing',
      projectId,
      provider: 'bing_webmaster',
      name: 'Bing Webmaster Tools',
      category: 'search_analytics',
      status: 'not_connected',
      permissionsRequested: ['Read keyword & crawl metrics'],
      lastSyncAt: null,
      lastError: null,
    },
    {
      id: 'int_wp',
      projectId,
      provider: 'wordpress',
      name: 'WordPress',
      category: 'cms',
      status: 'not_connected',
      permissionsRequested: ['Update post metadata & alt text', 'Publish approved drafts'],
      lastSyncAt: null,
      lastError: null,
    },
    {
      id: 'int_openai',
      projectId,
      provider: 'openai_api',
      name: 'OpenAI Visibility Runner',
      category: 'ai_provider',
      status: 'not_connected',
      permissionsRequested: ['Run sampled GEO visibility prompts'],
      lastSyncAt: null,
      lastError: null,
    },
    {
      id: 'int_gemini',
      projectId,
      provider: 'gemini_api',
      name: 'Google Gemini Visibility Runner',
      category: 'ai_provider',
      status: 'not_connected',
      permissionsRequested: ['Run sampled GEO visibility prompts'],
      lastSyncAt: null,
      lastError: null,
    },
    {
      id: 'int_perplexity',
      projectId,
      provider: 'perplexity_api',
      name: 'Perplexity Sonar Runner',
      category: 'ai_provider',
      status: 'not_connected',
      permissionsRequested: ['Run sampled GEO citation prompts'],
      lastSyncAt: null,
      lastError: null,
    },
    {
      id: 'int_shopify',
      projectId,
      provider: 'shopify',
      name: 'Shopify',
      category: 'coming_soon',
      status: 'coming_soon',
      permissionsRequested: ['Product & collection SEO metadata'],
      lastSyncAt: null,
      lastError: null,
    },
    {
      id: 'int_webflow',
      projectId,
      provider: 'webflow',
      name: 'Webflow',
      category: 'coming_soon',
      status: 'coming_soon',
      permissionsRequested: ['CMS item publishing & SEO fields'],
      lastSyncAt: null,
      lastError: null,
    },
    {
      id: 'int_wix',
      projectId,
      provider: 'wix',
      name: 'Wix',
      category: 'coming_soon',
      status: 'coming_soon',
      permissionsRequested: ['Page SEO metadata updates'],
      lastSyncAt: null,
      lastError: null,
    },
    {
      id: 'int_hubspot',
      projectId,
      provider: 'hubspot',
      name: 'HubSpot CMS',
      category: 'coming_soon',
      status: 'coming_soon',
      permissionsRequested: ['Blog & landing page publishing'],
      lastSyncAt: null,
      lastError: null,
    },
  ];
  return base.map((item) => {
    const override = state.customIntegrations[`${projectId}:${item.provider}`];
    return override ? { ...item, ...override } : item;
  });
}

export function getNotificationsEmpty(): Notification[] {
  return [];
}
