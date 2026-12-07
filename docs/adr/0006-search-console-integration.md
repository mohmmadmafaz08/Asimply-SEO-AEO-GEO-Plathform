# 0006 — Search Console integration: separate Google OAuth, encrypted tokens, service-only writes

Date: 2026-12-06. Status: accepted for local development (M5). Details: `docs/architecture/m5-seo-intelligence.md`.

## Context

M5 adds Google Search Console data to each verified project. Two things come with it:
- a long-lived Google credential, the refresh token;
- third-party data inside the tenant boundary, including page URLs with query strings.

The product signs users in with Clerk (ADR 0004). Browser reads already follow column allowlists and masked display
columns (ADR 0005).

## Decision

1. **Separate Google OAuth.** Google OAuth is separate from Clerk sign-in and does not use a Clerk social connection.
   - The authorization is per project, owned by the organization, and started by an owner, admin or editor.
   - The only scope requested is `webmasters.readonly`, with a PKCE (S256) authorization code flow.
   - The server generates a single-use state of 10 minutes. Only the state's hash is stored, and the state is bound
     to the user and project.
   - There is one redirect URI, taken from configuration.
2. **Refresh tokens.**
   - Encrypted with AES-256-GCM in the Edge Function, with a fresh 12-byte nonce per record. The additional
     authenticated data is the connection ID, so ciphertext copied to another row does not decrypt.
   - The key (`INTEGRATION_ENCRYPTION_KEY`) lives only in the function environment, and `key_version` allows
     rotation.
   - Access tokens are never stored.
   - Token, nonce, key version, granted scope and OAuth states are readable by `service_role` only: no column grant,
     no RPC.
3. **Writes.**
   - Connections, sync runs, observations and insights are written only by service-role functions.
   - Members write only saved keywords: editors insert them and change tags; RLS and the column grant on `tags`
     enforce this.
4. **Reads.**
   - Browser reads use the ADR 0005 model: column allowlists, masked `*_display` columns for page URLs and evidence,
     security-invoker RPCs.
   - Every new browser-visible object is in `audit_privileges_test.sql`.
5. **Property data.** One property per project. Changing the property deletes the previous property's data in the
   same transaction, so a project's data never mixes properties.
6. **No AI in M5.** Intent, candidates and recommendations come from deterministic, versioned rules (`intent-v1`,
   `content-v1`, `seo-v1`). The UI shows the rules' signals and evidence, and no confidence percentages.

## Consequences

- **Reconnection.** Rotating or losing the encryption key makes stored tokens unreadable, so users must reconnect.
  Re-encryption under a new `key_version` is a release task.
- **Live validation.** Until a Google Cloud OAuth client exists, the flow is validated only against fixtures and a
  local fake. A live run is a release gate.
- **Consent screen.** Leaving Testing status for external users requires Google's OAuth app verification.
- **Masking limits.** Masking of page URLs is heuristic, as in ADR 0005: it is display minimization, not a guarantee
  that URLs contain no secrets.

## Addendum (2026-12-07): seo-v2

1. **Thresholds per project.** Minimum-evidence thresholds can be overridden per project (`seo_settings`), within fixed
   bounds that the Edge Function (zod) and the database (`seo_internal.valid_thresholds`, a table check) both enforce.
   A changed default is still a rule change and still needs a new engine version. The thresholds a generation used
   are stored with it and repeated in each recommendation's evidence.
2. **URL Inspection.** The existing connection and the `webmasters.readonly` scope are reused; no new scope is
   requested. Results are cached per page for 24 hours (1 hour on a forced refresh), and requests are capped at 100
   per project per rolling 24 hours (`gsc_inspection_usage`, service-only). Only the index-status part of Google's
   response is kept. Raw URLs (inspected page and both canonicals) are service-only; members read masked
   `*_display` columns.
3. **Google and Asimply are kept apart.** Google's report (verdict, coverage, canonicals) is stored and shown
   separately from the Website Audit's indexability. A difference between them becomes an `indexing_conflict`
   recommendation that names both sources; it is never merged into an audit finding.
4. **Google-derived data.** A property change or a disconnect with deletion also deletes inspections and the
   recommendations built on `search_console` or `url_inspection` sources (`seo_internal.delete_google_data`).
   Thresholds are project settings and stay.
