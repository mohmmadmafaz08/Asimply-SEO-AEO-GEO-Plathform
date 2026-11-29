# Asimply — Frontend-to-Backend Handoff Guide

The front end is strictly typed (`/src/lib/types.ts`) and shows only data that exists in Supabase. There is no demo mode and no mock data in application code. Modules without a backend show a "Not available yet" state. Clerk handles authentication. The browser Supabase client sends Clerk session tokens to the Supabase Data API, where RLS policies protect organization and project data.

Set `VITE_CLERK_PUBLISHABLE_KEY`, `VITE_SUPABASE_URL`, and `VITE_SUPABASE_PUBLISHABLE_KEY` in `.env.local`. The Clerk publishable key is public; do not put a Clerk secret key or Supabase service-role key in browser code. Connect the Clerk application to Supabase (Clerk's Supabase integration, and Clerk under Supabase **Authentication > Third-Party Auth**). Apply the migrations before using workspace data. Website verification and homepage extraction use the `create-verification`, `verify-site` and `start-analysis` Edge Functions.

## Routes

| Path | Purpose |
|---|---|
| `/app` | Entry: sends the user to their last used configured project, or to the unfinished onboarding step. `/app?org=<id>` switches organization. |
| `/app/p/:projectId/<section>` | Project workspace. Sections: `overview`, `audit`, `seo`, `aeo`, `geo`, `ai-visibility`, `competitors`, `content`, `action-plan`, `reports`, `settings`. |
| `/app/p/:projectId/settings/:tab` | Settings tabs: `project`, `business-context`, `audit-log`, `organization`, `team`, `integrations`, `billing`. |
| `/onboarding` | Resumes the first unfinished step. `?project=<id>` resumes one project, `?mode=new-project&org=<id>` adds a website, `?mode=new-organization` creates an organization. |
| `/app/<legacy>` | Old paths such as `/app/team` or `/app/seo` redirect into the current project. |

Onboarding progress is derived from persisted state only (`src/features/workspace/progress.ts`): organization membership, a project, `verification_status = 'verified'` with `verified_at`, and a `business_contexts` row. A project with all four is "configured" and opens in the workspace. See `docs/adr/0001-project-scoped-workspace.md`.

## Data access (`/src/lib/api/*`)

Every method returns `Promise<ApiResult<T>>` and validates responses with zod.

| Method | Backend |
|---|---|
| `authApi.loadCurrentWorkspace` | RLS reads of `organization_members`, `organizations`, `projects`, `business_contexts(project_id)` |
| `authApi.createOrganization` / `updateOrganization` | `create_organization` RPC / RLS update of `organizations.name` (owners and admins) |
| `authApi.createProject` | RLS insert into `projects` (owners, admins, editors) |
| `authApi.getBusinessContext` / `updateBusinessContext` | RLS read / upsert of `business_contexts` |
| `authApi.createVerificationChallenge` | `create-verification` Edge Function (reuses the current pending token) |
| `authApi.verifyProjectOwnership` | `verify-site` Edge Function; only marks a project verified after a real check |
| `startAnalysisRun` | `start-analysis` Edge Function: creates or recovers the project's active run (`create_analysis_run`) and dispatches it to Inngest |
| `getAnalysisRuns` | RLS read of `analysis_runs`, summarized into active run, latest success and latest failure |
| `getVerificationAuditLog` | RLS read of `verification_audit_log` |
| `getRun` / `getRunHistory` | RLS reads of `analysis_runs`, always filtered by `project_id`; history paged 20 at a time |
| `getRunFindings` / `getRunPages` | RLS reads of one run's findings (with their page, one request) and pages; bounded at 1000 / 500 |

Background analysis: see `docs/adr/0002-background-analysis-runs.md` and `docs/runbook/inngest-setup.md`.

Website Audit: see `docs/adr/0003-website-audit.md`.

Not built yet: full-site crawling, integrations, team invitations, billing, notifications, AI visibility tests.
