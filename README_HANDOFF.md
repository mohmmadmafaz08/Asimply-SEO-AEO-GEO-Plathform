# Asimply — Frontend-to-Backend Handoff Guide

This front-end application is modular, strictly typed (`/src/lib/types.ts`), and defaults to **empty / not configured** across feature dashboards. Clerk handles authentication. The browser Supabase client sends Clerk session tokens to the Supabase Data API, where RLS policies protect the organization/project workspace. Other feature APIs remain unconfigured. Sample data lives in `/src/mocks/demoData.ts` and is returned only when the developer-only **Demo data** switch (`Settings > Developer`) is enabled.

Set `VITE_CLERK_PUBLISHABLE_KEY`, `VITE_SUPABASE_URL`, and `VITE_SUPABASE_PUBLISHABLE_KEY` in `.env.local`. The Clerk publishable key is public; do not put a Clerk secret key or Supabase service-role key in browser code. Connect the selected Clerk application to Supabase through Clerk's Supabase integration setup and add Clerk under Supabase **Authentication > Third-Party Auth**. Apply the migrations before using workspace data. Configure sign-in methods and redirect domains in Clerk for deployed environments. Website ownership verification uses authenticated Supabase Edge Functions; deploy the current `create-verification` and `verify-site` functions before testing a live challenge.

## Architecture & Next.js App Router Portability

- `/src/lib/config.ts`: Single source of truth for product name (`Asimply`), logo path, tagline, feature flags, AI models, and plan definitions (`Starter`, `Growth`, `Professional`, `Agency`).
- `/src/app-routes/*`: Route-level default-exported page components containing zero router logic—ready to drop into Next.js `app/*/page.tsx`.
- `/src/lib/api/*`: Typed async service modules wrapped by TanStack Query hooks. Every method returns `Promise<ApiResult<T>>`.

---

## API Service Mapping

### 1. Authentication & Onboarding (`/src/lib/api/authApi.ts`)

| Service Method | Supabase behavior | Request Payload | Response `data` Shape |
|---|---|---|---|
| Clerk `<SignIn />` / `<SignUp />` | Clerk email/password and configured social sign-in | Clerk Dashboard configuration | Clerk session |
| Clerk sign-in recovery flow | Clerk password recovery and verification | Clerk Dashboard email configuration | Clerk session |
| Clerk `signOut` | Ends the active Clerk session | — | Signed-out state |
| `authApi.createOrganization` | `create_organization` RPC; creator membership is assigned under RLS | `{ name: string; companyType: CompanyType }` | `Organization` |
| `authApi.getProjects` / `authApi.loadCurrentWorkspace` | Clerk-subject-filtered reads from `organizations`, `organization_members`, and `projects` under Supabase RLS | Clerk user ID / optional organization ID | `Project[]` / workspace snapshot |
| `authApi.createProject` | Insert into `public.projects` under organization membership RLS | `{ organizationId, name, url, verificationMethod? }` | `Project` |
| `authApi.verifyProjectOwnership` | Not configured outside demo mode; never marks a live project verified | `{ method: VerificationMethod }` | `Project` or configuration error |
| `authApi.updateBusinessContext` / `authApi.toggleArchiveProject` | RLS-checked updates to `public.projects` | Project ID and changed fields | `Project` / archive state |

### 2. SEO & Crawler (`/src/lib/api/seoApi.ts`)

| Service Method | Future Endpoint | Request Payload / Params | Response `data` Shape |
|---|---|---|---|
| `seoApi.getOverview` | `GET /api/projects/:projectId/overview` | `projectId` | `OverviewMetrics` |
| `seoApi.getCrawls` | `GET /api/projects/:projectId/crawls` | `projectId` | `CrawlJob[]` |
| `seoApi.startCrawl` | `POST /api/projects/:projectId/crawls` | `{ pageLimit: number; triggeredBy: string }` | `CrawlJob` |
| `seoApi.cancelCrawl` | `POST /api/projects/:projectId/crawls/:crawlId/cancel` | `crawlId` | `{ cancelled: boolean; crawlId: string }` |
| `seoApi.getIssues` | `GET /api/projects/:projectId/seo/issues` | `{ severity?, category?, status?, search? }` | `SeoIssue[]` |
| `seoApi.updateIssueStatus` | `PATCH /api/projects/:projectId/seo/issues/:issueId` | `{ status: IssueStatus }` | `{ issueId: string; status: IssueStatus }` |
| `seoApi.getPages` | `GET /api/projects/:projectId/seo/pages` | `projectId` | `WebsitePage[]` |
| `seoApi.getKeywords` | `GET /api/projects/:projectId/seo/keywords` | `projectId` | `Keyword[]` |
| `seoApi.addKeyword` | `POST /api/projects/:projectId/seo/keywords` | `{ term: string; targetUrl?: string }` | `Keyword` |
| `seoApi.getTechnicalSummary` | `GET /api/projects/:projectId/seo/technical` | `projectId` | `TechnicalAuditSummary \| null` |
| `seoApi.getCoreWebVitals` | `GET /api/projects/:projectId/seo/cwv` | `projectId` | `CoreWebVitalsSummary` |

### 3. AEO Intelligence (`/src/lib/api/aeoApi.ts`)

| Service Method | Future Endpoint | Request Payload | Response `data` Shape |
|---|---|---|---|
| `aeoApi.getBreakdown` | `GET /api/projects/:projectId/aeo/breakdown` | `projectId` | `AeoReadinessBreakdown` |
| `aeoApi.getQuestions` | `GET /api/projects/:projectId/aeo/questions` | `projectId` | `AeoQuestion[]` |
| `aeoApi.getPageAnalyses` | `GET /api/projects/:projectId/aeo/pages` | `projectId` | `AeoPageAnalysis[]` |
| `aeoApi.getBusinessFacts` | `GET /api/projects/:projectId/aeo/facts` | `projectId` | `BusinessFact[]` |
| `aeoApi.addBusinessFact` | `POST /api/projects/:projectId/aeo/facts` | `{ label, factText, verifiedByUser }` | `BusinessFact` |
| `aeoApi.getFaqOpportunities` | `GET /api/projects/:projectId/aeo/faqs` | `projectId` | `FaqOpportunity[]` |
| `aeoApi.generateFaqFromFacts` | `POST /api/projects/:projectId/aeo/faqs/generate` | `{ factIds: string[], targetUrl: string }` | `FaqOpportunity` |
| `aeoApi.updateFaqStatus` | `PATCH /api/projects/:projectId/aeo/faqs/:faqId` | `{ status, draftAnswer? }` | `{ faqId, status }` |
| `aeoApi.getSchemaValidations` | `GET /api/projects/:projectId/aeo/schema` | `projectId` | `SchemaValidationItem[]` |

### 4. GEO Visibility (`/src/lib/api/geoApi.ts`)

| Service Method | Future Endpoint | Request Payload | Response `data` Shape |
|---|---|---|---|
| `geoApi.getSummary` | `GET /api/projects/:projectId/geo/summary` | `projectId` | `GeoDashboardSummary` |
| `geoApi.getPrompts` | `GET /api/projects/:projectId/geo/prompts` | `projectId` | `AiPrompt[]` |
| `geoApi.addPrompt` | `POST /api/projects/:projectId/geo/prompts` | `{ promptText, topicTag, sampleCount }` | `AiPrompt` |
| `geoApi.togglePrompt` | `PATCH /api/projects/:projectId/geo/prompts/:promptId` | `{ enabled: boolean }` | `{ promptId, enabled }` |
| `geoApi.getRuns` | `GET /api/projects/:projectId/geo/runs` | `projectId` | `AiVisibilityRun[]` |
| `geoApi.runVisibilityTest` | `POST /api/projects/:projectId/geo/runs` | `{ projectId, providers, promptIds, samplesPerPrompt }` | `AiVisibilityRun` |

### 5. AI Autopilot, Policies, Audit Log & Content Studio (`/src/lib/api/autopilotApi.ts`)

| Service Method | Future Endpoint | Request Payload | Response `data` Shape |
|---|---|---|---|
| `autopilotApi.getTasks` | `GET /api/projects/:projectId/autopilot/tasks` | `projectId` | `OptimizationTask[]` |
| `autopilotApi.createTaskFromFinding` | `POST /api/projects/:projectId/autopilot/tasks` | `Omit<OptimizationTask, 'id' \| 'createdAt' \| 'updatedAt'>` | `OptimizationTask` |
| `autopilotApi.updateTaskStatus` | `POST /api/projects/:projectId/autopilot/tasks/:taskId/approve` | `{ status: TaskStatus; note?: string }` | `{ taskId, status, note? }` |
| `autopilotApi.editTaskProposal` | `PATCH /api/projects/:projectId/autopilot/tasks/:taskId` | `{ afterValue: string }` | `{ taskId }` |
| `autopilotApi.rollbackTask` | `POST /api/projects/:projectId/autopilot/tasks/:taskId/rollback` | `taskId` | `{ taskId, rolledBack: boolean }` |
| `autopilotApi.getPolicies` | `GET /api/projects/:projectId/autopilot/policies` | — | `ApprovalPolicy[]` |
| `autopilotApi.updatePolicy` | `PATCH /api/projects/:projectId/autopilot/policies/:actionType` | `{ mode }` | `ApprovalPolicy[]` |
| `autopilotApi.getExecutionLogs` | `GET /api/projects/:projectId/autopilot/logs` | `projectId` | `ExecutionLog[]` |
| `autopilotApi.getContentAssets` | `GET /api/projects/:projectId/content` | `projectId` | `ContentAsset[]` |
| `autopilotApi.createContentAsset` | `POST /api/projects/:projectId/content` | `{ title, targetKeywordOrQuestion, searchIntent, audience }` | `ContentAsset` |
| `autopilotApi.updateContentAsset` | `PATCH /api/projects/:projectId/content/:contentId` | `Partial<ContentAsset>` | `{ contentId }` |
| `autopilotApi.publishToWordPress` | `POST /api/projects/:projectId/content/:contentId/publish-wordpress` | `contentId` | `{ publishedUrl: string }` |

### 6. Integrations, Competitors, Analytics, Team, Billing, Notifications & Admin (`/src/lib/api/workspaceApi.ts`)

| Service Method | Future Endpoint | Request Payload | Response `data` Shape |
|---|---|---|---|
| `integrationsApi.list` | `GET /api/projects/:projectId/integrations` | `projectId` | `Integration[]` |
| `integrationsApi.connect` | `POST /api/projects/:projectId/integrations/:provider/connect` | `{ credentials? }` | `Integration` |
| `integrationsApi.testWordPressConnection` | `POST /api/projects/:projectId/integrations/wordpress/test` | `{ siteUrl, username, applicationPassword }` | `{ reachable: boolean; siteName: string }` |
| `integrationsApi.disconnect` | `POST /api/projects/:projectId/integrations/:provider/disconnect` | `provider` | `{ disconnected: boolean }` |
| `competitorsApi.list` | `GET /api/projects/:projectId/competitors` | `projectId` | `Competitor[]` |
| `competitorsApi.add` | `POST /api/projects/:projectId/competitors` | `{ name, domain }` | `Competitor` |
| `analyticsApi.getReports` | `GET /api/projects/:projectId/analytics/reports` | `{ from?, to? }` | `AnalyticsReport[]` |
| `analyticsApi.exportReportPdf` | `POST /api/projects/:projectId/analytics/reports/:reportId/export-pdf` | `reportId` | `{ queued: boolean; reportId: string }` |
| `teamApi.list` | `GET /api/organizations/:orgId/team` | `organizationId` | `{ members: TeamMember[]; invites: TeamInvite[] }` |
| `teamApi.inviteMember` | `POST /api/organizations/:orgId/team/invites` | `{ email, role }` | `TeamInvite` |
| `teamApi.removeMember` | `DELETE /api/organizations/:orgId/team/members/:memberId` | `memberId` | `{ removed: boolean }` |
| `billingApi.getSubscription` | `GET /api/organizations/:orgId/billing` | `organizationId` | `Subscription` |
| `billingApi.upgradePlan` | `POST /api/organizations/:orgId/billing/upgrade` | `{ planId }` | `{ planId }` |
| `notificationsApi.list` | `GET /api/notifications` | — | `Notification[]` |
| `notificationsApi.markAllRead` | `POST /api/notifications/mark-all-read` | — | `{ updated: boolean }` |
| `adminApi.getSummary` | `GET /api/admin/summary` | Requires `platform_admin` | `PlatformAdminSummary` |
