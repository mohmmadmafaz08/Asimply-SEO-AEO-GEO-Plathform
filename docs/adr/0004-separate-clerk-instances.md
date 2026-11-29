# 0004 — Production trusts only the Clerk production instance

Date: 2026-11-29. Status: accepted, cut-over in progress.

## Context

A Clerk development secret key was pushed to the public repository in commit `944cd29`. It has been
rotated and the old key is revoked (Clerk returns 401). The underlying problem remains: production
Edge Functions verify tokens against the development instance (`CLERK_JWT_ISSUER` / `CLERK_JWKS_URL`),
and the signed-in E2E test user held a viewer membership in a real production organization. That
membership has been removed.

## Decision

- Production (Supabase project `obryxulullznoveuigfk`, deployed frontend) uses a Clerk **production**
  instance only: `pk_live_` in the frontend, the production issuer and JWKS URL in Edge Function secrets.
  Tokens from the development instance are rejected.
- The development instance serves local development and signed-in E2E, against local Supabase
  (`supabase start`). No test user has a membership in production.
- Existing production users are moved to production Clerk ids by `scripts/migrate-clerk-identities.mjs`
  (dry run by default). It matches by verified email (or an existing `external_id` link), refuses
  ambiguous or conflicting matches, and rewrites only the columns that grant access:
  `organization_members.user_id` and `organizations.created_by`, in one atomic statement that checks
  every row count. History (`analysis_runs.requested_by`, `verification_audit_log`,
  `verification_rate_limits`) keeps the development id; each production user's Clerk `external_id`
  records it, so history stays attributable without rewriting audit records.

## Consequences

- A leaked development key can no longer reach production data.
- Production sign-in requires a domain Clerk can issue certificates for, and separate OAuth credentials
  for any social providers.
- Signed-in E2E no longer runs against production; `npm run test:e2e:preflight` will be pointed at local
  Supabase as part of the cut-over.
