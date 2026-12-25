# 0004 — Authentication and environment isolation

Date: 2026-11-29. Status: accepted. Production isolation is a **mandatory pre-launch requirement**.

## Context

A Clerk development secret key was pushed to the public repository in commit `944cd29`. It has been
rotated and the old key is revoked (Clerk returns 401). The hosted Supabase project
`obryxulullznoveuigfk` verifies tokens from the Clerk development instance, in two places: Edge Function
secrets (`CLERK_JWT_ISSUER`, `CLERK_JWKS_URL`) and Supabase third-party auth for PostgREST. A stale
E2E test-user viewer membership in a non-test organization has been removed.

Asimply is not deployed publicly. The app runs only on localhost.

## Decision: development phase (now)

- The Clerk development instance serves local development.
- The hosted Supabase project is classified **development-only** while it holds no real customer data and
  has no public production dependency (no deployed frontend, no waitlist or marketing data, no storage).
  The data was checked on 2026-11-29 (3 organizations, 3 projects, 6 runs, all created by two Google
  accounts; no storage, no waitlist data). **Confirmed by the owner on 2026-11-30**: both owner
  accounts belong to the Asimply team. If any real customer signs up or any public frontend points at it, the
  classification ends and the pre-launch requirements below apply first.
- Signed-in E2E runs against local Docker Supabase (`supabase start`) with fixture data. The E2E test user
  has no membership in the hosted project.
- Inngest: the hosted project keeps its current Inngest Cloud environment for live runs (free tier, no
  new paid service). Local E2E uses the Inngest Dev Server (`npx inngest-cli dev`), with no cloud keys.
- Secret scanning: pre-commit hook and CI (`.github/workflows/secret-scan.yml`) stay mandatory.

## Mandatory before any public launch or real customer data

1. Create a Clerk production instance for `app.asimply.in`, with production Google OAuth credentials.
2. Use a Supabase project for production that trusts **only** the production Clerk instance, in both the
   Edge Function secrets and Supabase third-party auth. Verify that a development-instance token is
   rejected by PostgREST and by every Edge Function.
3. Move existing users with `scripts/migrate-clerk-identities.mjs` (dry run first; apply only after the
   plan is reviewed). It matches by verified email or an existing `external_id` link, refuses ambiguous
   or conflicting matches, and rewrites only `organization_members.user_id` and
   `organizations.created_by` in one atomic statement that checks every row count. History keeps the
   development id; the production user's Clerk `external_id` records it.
4. Use a separate Inngest production environment with its own keys.
5. No test user holds a membership in production.
6. GitHub secret scanning and push protection enabled; repository visibility reviewed.
   Status 2026-11-30 (owner-reported): secret scanning **on**; push protection **not enabled**; repository
   visibility **public**. Both remain open. The local pre-commit hook and CI scan remain the active controls.
   Status 2026-12-25 (read through the GitHub API): secret scanning **on**, push protection **on**, repository visibility
   **public**. Only the visibility review remains open.
