export type Role = 'viewer' | 'editor' | 'admin' | 'owner' | 'platform_admin';

export type CompanyType =
  | 'SMB'
  | 'Startup/SaaS'
  | 'Agency'
  | 'E-commerce'
  | 'Consultant/Professional services'
  | 'Local business/Clinic'
  | 'In-house team';

export type VerificationMethod = 'dns_txt' | 'html_meta' | 'file_upload';
export type VerificationStatus = 'pending' | 'verified' | 'failed';
export type VerificationChallengeStatus = 'pending' | 'failed' | 'verified';
export interface VerificationChallenge {
  id: string;
  projectId: string;
  method: VerificationMethod;
  token: string;
  status: VerificationChallengeStatus;
  attempts: number;
  expiresAt: string;
  createdAt: string;
}

export type Severity = 'critical' | 'high' | 'medium' | 'low';
export type IssueStatus = 'open' | 'in_progress' | 'fixed' | 'ignored';
export type IssueCategory =
  | 'indexability'
  | 'metadata'
  | 'headings'
  | 'links'
  | 'schema'
  | 'performance'
  | 'media'
  | 'technical';

export type CrawlStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';

export type TaskStatus =
  | 'suggested'
  | 'awaiting_approval'
  | 'in_progress'
  | 'verified'
  | 'failed'
  | 'rejected';

export type TaskModule = 'SEO' | 'AEO' | 'GEO' | 'Content';
export type RiskLevel = 'low' | 'medium' | 'high';

export type AgentSource =
  | 'SEO Agent'
  | 'AEO Agent'
  | 'GEO Agent'
  | 'Content Agent'
  | 'Execution Agent'
  | 'Performance Agent'
  | 'Orchestrator';

export type IntegrationStatus = 'not_connected' | 'connecting' | 'connected' | 'error' | 'coming_soon';

export type IntegrationProvider =
  | 'google_search_console'
  | 'ga4'
  | 'bing_webmaster'
  | 'wordpress'
  | 'openai_api'
  | 'gemini_api'
  | 'perplexity_api'
  | 'shopify'
  | 'webflow'
  | 'wix'
  | 'hubspot';

export interface ApiError {
  code: string;
  message: string;
  retryable?: boolean;
}

export interface ApiResult<T> {
  ok: boolean;
  data: T | null;
  error?: ApiError;
  meta?: {
    total?: number;
    page?: number;
    pageSize?: number;
    configured?: boolean;
  };
}

export interface UserProfile {
  id: string;
  email: string;
  fullName: string;
  emailVerified: boolean;
  role: Role;
  avatarUrl?: string;
}

export interface Organization {
  id: string;
  name: string;
  companyType: CompanyType;
  createdAt: string;
  planId: 'starter' | 'growth' | 'professional' | 'agency';
}

export interface BusinessContext {
  industry: string;
  targetLocations: string[];
  productsServices: string[];
  competitorUrls: string[];
  targetAudience: string;
}

export interface Project {
  id: string;
  organizationId: string;
  name: string;
  domain: string;
  normalizedUrl: string;
  verificationStatus: VerificationStatus;
  verificationMethod: VerificationMethod;
  verificationToken: string;
  verifiedAt: string | null;
  lastCrawlAt: string | null;
  pagesAnalysed: number | null;
  archived: boolean;
  /** Whether a row exists in business_contexts for this project. */
  hasBusinessContext: boolean;
  createdAt: string;
}

export interface CrawlJob {
  id: string;
  projectId: string;
  status: CrawlStatus;
  pageLimit: number;
  pagesDiscovered: number;
  pagesAnalysed: number;
  errorsCount: number;
  startedAt: string;
  completedAt: string | null;
  triggeredBy: string;
}

export interface WebsitePage {
  id: string;
  projectId: string;
  url: string;
  statusCode: number;
  title: string | null;
  metaDescription: string | null;
  wordCount: number;
  indexable: boolean;
  canonicalUrl: string | null;
  issuesCount: number;
  headingsOutline: { level: 'H1' | 'H2' | 'H3'; text: string }[];
  internalLinksCount: number;
  externalLinksCount: number;
  schemaTypesFound: string[];
  imagesMissingAlt: number;
  lastCrawledAt: string;
}

export interface SeoIssue {
  id: string;
  projectId: string;
  title: string;
  affectedUrl: string;
  severity: Severity;
  category: IssueCategory;
  estimatedImpact: 'high' | 'medium' | 'low';
  effort: 'low' | 'medium' | 'high';
  status: IssueStatus;
  explanation: string;
  whyItMatters: string;
  recommendedSolution: string;
  copyReadyFix: string;
  detectedBy: AgentSource;
  history: { timestamp: string; actor: string; note: string }[];
  detectedAt: string;
}

export interface Keyword {
  id: string;
  projectId: string;
  term: string;
  searchVolume: number | null;
  difficulty: number | null;
  currentPosition: number | null;
  change: number | null;
  targetUrl: string | null;
  source: 'Search Console' | 'Bing Webmaster' | 'Manual' | 'Keyword Provider';
  updatedAt: string;
}

export interface TechnicalAuditSummary {
  robotsTxtFound: boolean;
  robotsTxtPreview: string | null;
  sitemapFound: boolean;
  sitemapUrl: string | null;
  sitemapUrlsCount: number | null;
  indexablePagesCount: number | null;
  nonIndexablePagesCount: number | null;
  redirectChainsCount: number | null;
  canonicalMismatchesCount: number | null;
}

export interface CoreWebVitalsSummary {
  measured: boolean;
  lcpSeconds: number | null;
  inpMs: number | null;
  cls: number | null;
  measuredAt: string | null;
  source: string | null;
}

export interface OverviewMetrics {
  overallScore: number | null;
  seoHealthScore: number | null;
  aeoReadinessScore: number | null;
  geoVisibilityEstimate: number | null;
  pagesAnalysed: number | null;
  organicClicks: number | null;
  organicImpressions: number | null;
  aiMentionRateEstimate: number | null;
  aiCitationRateEstimate: number | null;
  completedVerifiedTasks: number;
  pendingApprovals: number;
  searchConsoleConnected: boolean;
  geoLastSampledAt: string | null;
  geoSampleCount: number | null;
  trendSeries: {
    date: string;
    clicks: number | null;
    impressions: number | null;
    aiMentionRate: number | null;
  }[];
}

export interface AeoReadinessBreakdown {
  overallScore: number | null;
  questionCoverage: number | null;
  contentStructure: number | null;
  readability: number | null;
  structuredData: number | null;
}

export interface AeoQuestion {
  id: string;
  projectId: string;
  question: string;
  intent: 'informational' | 'commercial' | 'comparison' | 'transactional';
  coverageStatus: 'answered' | 'partial' | 'missing';
  bestMatchingUrl: string | null;
}

export interface AeoPageAnalysis {
  id: string;
  projectId: string;
  url: string;
  answerReadinessScore: number;
  suggestedHeadings: string[];
  conciseAnswerRecommendation: string;
}

export interface BusinessFact {
  id: string;
  projectId: string;
  label: string;
  factText: string;
  verifiedByUser: boolean;
  verifiedAt: string | null;
}

export interface FaqOpportunity {
  id: string;
  projectId: string;
  question: string;
  draftAnswer: string;
  basedOnFactIds: string[];
  targetUrl: string;
  status: 'draft' | 'approved' | 'rejected';
}

export interface SchemaValidationItem {
  id: string;
  projectId: string;
  url: string;
  detectedTypes: string[];
  errors: string[];
  warnings: string[];
  currentJsonLd: string;
  suggestedJsonLd: string;
  suggestedType: string;
}

export interface AiPrompt {
  id: string;
  projectId: string;
  promptText: string;
  topicTag: string;
  source: 'generated' | 'custom';
  enabled: boolean;
  sampleCount: number;
}

export interface AiCitation {
  url: string;
  domain: string;
  frequency: number;
}

export interface AiVisibilityResponse {
  id: string;
  runId: string;
  promptId: string;
  promptText: string;
  provider: 'OpenAI' | 'Gemini' | 'Perplexity';
  model: string;
  sampleNumber: number;
  totalSamples: number;
  testedAt: string;
  answerText: string;
  brandMentioned: boolean;
  citedSources: string[];
  competitorsMentioned: string[];
  prominenceContext: string;
}

export interface AiVisibilityRun {
  id: string;
  projectId: string;
  createdAt: string;
  providers: ('OpenAI' | 'Gemini' | 'Perplexity')[];
  promptsCount: number;
  samplesPerPrompt: number;
  estimatedScore: number;
  brandMentionRate: number;
  citationRate: number;
  responses: AiVisibilityResponse[];
}

export interface GeoDashboardSummary {
  aiVisibilityScore: number | null;
  brandMentionRate: number | null;
  citationRate: number | null;
  lastTestedAt: string | null;
  lastSampleCount: number | null;
  providersTested: string[];
  competitorShare: { name: string; mentionRate: number; citationRate: number }[];
  topCitedSources: AiCitation[];
  brandAppearsQuestions: string[];
  competitorOnlyQuestions: { question: string; competitors: string[] }[];
  opportunities: string[];
  trend: { date: string; mentionRate: number; citationRate: number; provider: string; samples: number }[];
}

export interface ContentAsset {
  id: string;
  projectId: string;
  title: string;
  targetKeywordOrQuestion: string;
  searchIntent: string;
  audience: string;
  status: 'draft' | 'in_review' | 'approved' | 'ready_to_publish' | 'published';
  outline: string[];
  bodyMarkdown: string;
  internalLinkSuggestions: string[];
  sources: string[];
  recommendations: string[];
  agentSource: AgentSource;
  updatedAt: string;
}

export type ApprovalActionType =
  | 'crawl_analysis'
  | 'recommendations_drafts'
  | 'low_risk_metadata'
  | 'internal_links'
  | 'new_article_publish'
  | 'major_rewrite'
  | 'canonical_robots_indexing'
  | 'content_deletion';

export interface ApprovalPolicy {
  actionType: ApprovalActionType;
  label: string;
  description: string;
  mode: 'automatic' | 'requires_approval' | 'never_automated';
  locked: boolean;
  validateBeforeExecution?: boolean;
}

export interface OptimizationTask {
  id: string;
  projectId: string;
  title: string;
  objective: string;
  reason: string;
  affectedUrl: string;
  module: TaskModule;
  riskLevel: RiskLevel;
  expectedBenefit: string;
  confidence: 'high' | 'medium' | 'low';
  effort: 'low' | 'medium' | 'high';
  status: TaskStatus;
  agentSource: AgentSource;
  requiresExplicitApproval: boolean;
  neverAutomated: boolean;
  actionType: ApprovalActionType;
  beforeValue: string;
  afterValue: string;
  verificationStatus?: 'verified' | 'applied_not_verified' | 'failed';
  verificationNote?: string;
  rollbackAvailable: boolean;
  manualInstructions?: string[];
  createdAt: string;
  updatedAt: string;
}

export interface ExecutionLog {
  id: string;
  projectId: string;
  taskId: string | null;
  actor: string;
  action: string;
  targetUrl: string;
  beforeSummary: string;
  afterSummary: string;
  result: 'verified' | 'applied_not_verified' | 'failed' | 'approved' | 'rejected' | 'rolled_back';
  timestamp: string;
}

export interface Integration {
  id: string;
  projectId: string;
  provider: IntegrationProvider;
  name: string;
  category: 'search_analytics' | 'cms' | 'ai_provider' | 'coming_soon';
  status: IntegrationStatus;
  permissionsRequested: string[];
  lastSyncAt: string | null;
  lastError: string | null;
  configSummary?: Record<string, string>;
  errorLog?: { timestamp: string; message: string }[];
}

export interface Competitor {
  id: string;
  projectId: string;
  name: string;
  domain: string;
  source: 'manual' | 'provider_discovered';
  seoVisibilityEstimate: number | null;
  keywordOverlapCount: number | null;
  contentGapsCount: number | null;
  keyTopics: string[];
  aiMentionShareEstimate: number | null;
  aiCitationsCount: number | null;
  topReferencedSources: string[];
}

export interface AnalyticsReport {
  id: string;
  projectId: string;
  title: string;
  cadence: 'weekly' | 'monthly';
  periodStart: string;
  periodEnd: string;
  createdAt: string;
  measuredSummary: {
    clicks: number | null;
    impressions: number | null;
    ctrPercent: number | null;
    avgPosition: number | null;
  };
  estimatedAiSummary: {
    mentionRate: number | null;
    citationRate: number | null;
    sampleCount: number | null;
    providers: string[];
  };
  aiNarrativeSummary: string;
  completedTaskComparisons: {
    taskTitle: string;
    targetUrl: string;
    metricLabel: string;
    before: string;
    after: string;
  }[];
}

export interface TeamMember {
  id: string;
  organizationId: string;
  name: string;
  email: string;
  role: Exclude<Role, 'platform_admin'>;
  joinedAt: string;
  lastActiveAt: string | null;
}

export interface TeamInvite {
  id: string;
  organizationId: string;
  email: string;
  role: Exclude<Role, 'platform_admin' | 'owner'>;
  sentAt: string;
  expiresAt: string;
}

export interface Subscription {
  organizationId: string;
  planId: 'starter' | 'growth' | 'professional' | 'agency';
  status: 'active' | 'trialing' | 'past_due';
  currentPeriodEnd: string;
  paymentMethodSummary: string | null;
  usage: {
    websitesUsed: number;
    pagesCrawledThisMonth: number;
    aiVisibilityChecksUsed: number;
    optimizationTasksUsed: number;
    teamMembersUsed: number;
  };
  invoices: {
    id: string;
    date: string;
    amountInr: number;
    status: 'paid' | 'open';
    pdfUrl?: string;
  }[];
}

export interface Notification {
  id: string;
  title: string;
  description: string;
  category: 'crawl' | 'autopilot' | 'geo' | 'integration' | 'billing';
  read: boolean;
  createdAt: string;
  linkTo?: string;
}

export interface PlatformAdminSummary {
  users: { id: string; name: string; email: string; role: Role; orgName: string; createdAt: string }[];
  organizations: { id: string; name: string; companyType: CompanyType; planId: string; projectsCount: number }[];
  backgroundJobs: { id: string; type: string; orgName: string; status: string; startedAt: string }[];
  systemErrors: { id: string; service: string; message: string; timestamp: string }[];
  platformActivity: { id: string; actor: string; event: string; timestamp: string }[];
}
