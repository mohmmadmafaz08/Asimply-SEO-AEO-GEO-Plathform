# M6: WordPress integration and action engine

Status: **built for local development 2026-12-13 (§12).** Approved 2026-12-12 with amendments (§11); §11 overrides
§2–§9 where they differ. Validated against local Docker WordPress sites only. No write to a real website without a
separate explicit approval.

Goal: complete Analyse → Recommend → Approve → Apply → Verify → Report for a first customer pilot on WordPress, with
the smallest set of actions that is safe and useful.

## 1. What exists today (verified in the working tree)

- **Action Plan**: route `/app/p/:projectId/action-plan` renders `ModuleUnavailable` ("Not available yet",
  `src/features/workspace/modules.ts:56-65`). There is no task, approval or snapshot table or code anywhere.
- **Status model**: CLAUDE.md only (suggested, awaiting approval, approved, in progress, applied, verified, failed,
  rejected, rolled back). There is a working pattern to copy: `app_private.analysis_transition_allowed` (an immutable
  allow-list) and `transition_analysis_run` (row lock, `AT001` on an invalid transition, `service_role` only).
- **Sources of tasks**:
  - `analysis_findings`: `fingerprint` = sha256(rule|url|subject), `rule_version`, masked `evidence_display`.
    Rules that matter here: `metadata.title.{missing,long,short,duplicate}` and
    `metadata.description.{missing,long,short,duplicate}`.
  - `seo_recommendations`: stable `fingerprint` per type and subject; its comment already anticipates an Action Plan
    reference. Types that matter here: `weak_metadata`, `metadata_alignment`, `low_ctr`.
- **Credentials**: `_shared/seo/token-crypto.ts` (AES-256-GCM, 12-byte random nonce per record, key
  `INTEGRATION_ENCRYPTION_KEY`, associated data binding the ciphertext to its row). It is named for Google.
  Ciphertext columns are excluded from every browser grant, and `audit_privileges_test.sql` guards them.
- **Outbound HTTP**: `_shared/outbound.ts`:
  - resolves DNS and refuses non-public addresses, then connects to the pinned IP;
  - re-validates every redirect hop and caps size, time and redirects;
  - supports **GET/HEAD only**: no body, no custom headers, no `Authorization`.
- **Integrations UI**: `src/features/settings/tabs/IntegrationsTab.tsx` (a Search Console row; WordPress is listed as
  "not available yet").
- **No WordPress test environment** exists.

## 2. Scope for the pilot

**Executable actions (two):**

| Action | Created from | WordPress write |
|---|---|---|
| `set_seo_title` | `metadata.title.*` findings; `weak_metadata`, `metadata_alignment`, `low_ctr` recommendations | Yoast or Rank Math SEO title of the post or page |
| `set_meta_description` | `metadata.description.*` findings; the same recommendation types | Yoast or Rank Math meta description |

Why only these two:
- They are the most common findings.
- They are reversible and low-risk.
- They do not touch indexing.
- They can be verified from the public HTML with the parser we already have.

**Manual recommendations: everything else.** Each becomes a task of kind `manual`, with the same evidence, approval
and "mark done" flow, but Asimply never writes anything for it. Examples:
- headings, thin content and duplicates;
- internal links and orphans;
- canonical, robots and noindex, hreflang;
- availability problems;
- content gaps.

**Out of scope for the pilot** (each needs its own approval later):
- canonical, robots or noindex writes (CLAUDE.md lists them as sensitive);
- content rewrites and publishing;
- image alt text (there is no audit rule for it yet);
- schema;
- WordPress archives, taxonomies and the blog index, which can't be mapped reliably to one post.

**Who writes the proposed value.** There is no AI provider and no budget (the zero-spend constraint). So:
- An editor writes or edits the new title or description in the approval preview.
- Asimply checks it deterministically: length, not empty, no HTML, not identical to the current value, and not a
  duplicate of another page's title or description from the latest audit.
- AI drafting is a later change through the provider adapter, with a budget.

## 3. WordPress connection

**Authentication: an Application Password plus a small Asimply Connector plugin.**
- Application Passwords are built into WordPress core (5.6+). They work only over HTTPS and can be revoked per
  application.
- Core REST alone **can't** write Yoast or Rank Math fields: their meta is not exposed for writing. So the pilot needs
  a small plugin, `wordpress/asimply-connector/` (PHP, GPL, about 300 lines, no external calls). It adds
  `/wp-json/asimply/v1/`:
  - `GET /status`: plugin version, WordPress version, active SEO plugin (Yoast, Rank Math or none), the
    connecting user's capabilities.
  - `GET /resolve?url=`: public URL → post ID and type, via `url_to_postid`. Front page and posts page are handled
    explicitly; anything else is reported as unsupported.
  - `GET /seo?post=`: current SEO title and description, plus a `revision` hash of those two values.
  - `POST /seo`: body
    `{post, field, expected_hash, new_value, operation_id}`. It:
    1. checks `current_user_can('edit_post', id)`;
    2. compares and swaps: refuses with `409 changed` when the current hash ≠ `expected_hash`;
    3. writes through the active SEO plugin's own meta keys (Yoast `_yoast_wpseo_title` / `_yoast_wpseo_metadesc`,
       Rank Math `rank_math_title` / `rank_math_description`);
    4. records `operation_id` in post meta, so a repeated call returns the first result (idempotent).
  - Without Yoast or Rank Math: `status` reports `seo_plugin: none`, and both actions become manual for that site.
    We don't invent our own meta output.
- **Least privilege.** The setup guide asks for a dedicated WordPress user with the **Editor** role (it can't install
  plugins or change settings) and an Application Password named "Asimply". We store the username and the encrypted
  password. We never ask for an administrator password.

**Validation and capability discovery.** "Test connection" calls `/status` with the credentials. The site counts as
connected only when **all** of these hold:
- HTTPS;
- same site as the project's verified domain;
- `200` with a valid schema (zod);
- the plugin is present and its version is supported;
- the user can `edit_posts`.

The result is stored as `capabilities`. Otherwise the screen shows the exact failing check, never "connected".

**Outbound requests.** `outbound.ts` gains a `fetchVerifiedRequest`. It:
- adds `POST`, a JSON body (≤ 16 KiB), and a fixed header allow-list (`Authorization`, `Content-Type`);
- reuses the same DNS checks, IP pinning and timeouts;
- follows **no redirects** for authenticated requests (a redirect would leak credentials);
- allows only paths under `/wp-json/asimply/v1/`.

The host must be the project's verified domain. A local-only switch (`WORDPRESS_LOCAL_TEST=local`, refused unless the
Supabase URL is local, the same pattern as `ANALYSIS_SITE_SCOPE`) allows the local Docker WordPress over HTTP on a
private address, for tests only.

**Credential storage.**
- `token-crypto.ts` is generalized to `_shared/crypto/integration-secret.ts`, with Google kept as one context and no
  change to existing ciphertexts.
- The associated data is `wp-app-password:v1:<connectionId>:<projectId>`.
- A `401` from WordPress moves the connection to `reauth_required` and deletes the stored secret, as with Search
  Console.
- Disconnecting deletes the secret. Tasks and their history are kept.

## 4. Data model (one migration)

All tables:
- have RLS forced and tenant-isolation tests;
- give members a column allow-list only;
- take every write through `service_role` functions;
- are added to `audit_privileges_test.sql` in the same change.

- **`wp_connections`**
  - One per project.
  - `status`: `active`, `reauth_required` or `disconnected`.
  - `site_url`, `username` (service only), `secret_ciphertext`, `secret_nonce`, `key_version` (service only).
  - `plugin_version`, `seo_plugin`, `capabilities jsonb`, `last_checked_at`, `connected_by`.
- **`action_tasks`**
  - Identity: `project_id`, `organization_id`.
  - Source: `source_kind` (`audit_finding` or `seo_recommendation`), `source_fingerprint`, `source_run_id`,
    `rule_or_type`.
  - Kind: `kind` (`executable` or `manual`), `action_type`.
  - Target: `target_url` (service only), `target_url_display`, `wp_object` (`{type, id}`).
  - Evidence: `evidence_display`, `expected_outcome` (a fixed sentence per action type, for example "The page's
    meta description equals the approved text"; never a ranking claim).
  - Values: `before_value`, `before_hash`, `proposed_value`, `applied_hash`.
  - State: `status`, `version int` (optimistic lock), `no_longer_detected_at`.
  - At most one open task per (project, source fingerprint, action type).
- **`action_task_events`**
  - Append-only. A trigger refuses `UPDATE` and `DELETE`, even for the service role.
  - Columns: `from_status`, `to_status`, `actor_user_id`, `kind` (created, proposed, approved, rejected,
    apply_attempt, applied, verify_attempt, verified, verify_failed, rollback_attempt, rolled_back, conflict, error),
    `details jsonb` (masked: hashes, HTTP status, error codes, verification evidence; never credentials or full page
    content), `created_at`.
  - This is the immutable activity history and the "Report".
- **Usage limit:** `organization_usage_limits.max_wp_writes_per_day`, default 50.

**Transitions.** One allow-list (`app_private.action_transition_allowed`) and one `transition_action_task(task,
expected_version, to_status, actor, details)`. It locks the row, checks the version and the allow-list, and writes
the event in the same transaction.

| From | To | Who |
|---|---|---|
| suggested | awaiting approval | editor proposes a value; manual tasks go straight to awaiting approval |
| suggested, awaiting approval | rejected | editor |
| awaiting approval | approved | owner or admin (for the pilot; the proposer may approve only if they are owner or admin) |
| approved | in progress | server, on Apply |
| in progress | applied, failed | server |
| applied | verified | server, after re-fetch |
| applied, verified | in progress (rollback) | owner or admin |
| in progress (rollback) | rolled back, failed | server |
| failed | approved | owner or admin retries; the conflict check runs again |
| awaiting approval (manual) | applied | editor marks done; verification is then attempted where the rule allows |

## 5. Safe execution

Everything runs in an Inngest function `actionExecute`: one task at a time per project, `idempotency: taskId+version`,
3 retries for network errors only, and an `onFailure` that records `failed`.

1. **Approval.** No write without an `approved` event on this exact task version. Changing the proposed value after
   approval drops the task back to awaiting approval.
2. **Changed since generated.** Re-read `/seo` and compare its hash with `before_hash` (captured when the value was
   proposed). If it differs, record a `conflict`, mark the task failed with "Changed on the site since the task was
   prepared", and show the new current value.
3. **Write.** `POST /seo` with `expected_hash = before_hash` and `operation_id = task:<id>:v<version>`. The plugin's
   compare-and-swap closes the race between steps 2 and 3. A retry with the same operation ID returns the first
   result.
4. **Record.** `applied_hash` and the event.
5. **Partial failure.** Each task is one field of one post, so there are no multi-step writes to half-apply. A timeout
   after the request was sent is resolved by re-reading `/seo`: if it shows the new value it's applied, the old value
   means retry, anything else is a conflict.
6. **Rollback.**
   - Allowed only when the current hash equals `applied_hash`, meaning nobody has edited the field since.
   - It writes `before_value` through the same compare-and-swap.
   - If someone changed it, rollback is refused with an explanation. We never overwrite an unrelated later edit.
7. **Limits.** `max_wp_writes_per_day` and one write per second per domain.

## 6. Verification (no Firecrawl, ever, in M6)

- After `applied`, a verify step re-fetches the **public** page with `fetchVerifiedText` (our own SSRF-safe GET),
  parses it with the existing `extractHead`, and compares the `<title>` or meta description with the approved value
  (whitespace and entities normalized).
- Page caches and CDNs delay changes. Retries run at 1, 5, 30 and 120 minutes. Until a check matches, the task shows
  **"Applied, not verified"** with the last observation. After the last retry it stays like that, with
  "Check again" (manual).
- Every attempt is an event: time, HTTP status, observed hash and masked value, and the outcome.
- The UI states: "Verified means the live page now shows the change. It does not mean rankings, clicks or indexing
  changed." Later Search Console data for the page links from the task, still kept separate as measured data.

## 7. Product experience

- **Settings → Integrations → WordPress.**
  - Status follows the real test: connected, needs reconnect, not connected, plugin missing, no SEO plugin.
  - A connect dialog (site URL fixed to the verified domain, username, Application Password) and a step-by-step guide
    (install the plugin, create the Editor user and the Application Password).
  - Test again, disconnect.
- **Action Plan** replaces `ModuleUnavailable`, using the existing design system.
  - The list has status tabs (To review, Approved, Applied, Verified, Closed), a kind filter (executable or manual)
    and server cursor pages.
  - Each row: action, page (masked), source, status, last event.
  - Every state the CLAUDE.md product rules require: loading, empty, error, and not configured (no WordPress, which
    still allows manual tasks).
- **Task panel.**
  - The source finding or recommendation, linked back to the Website Audit or SEO Intelligence.
  - Evidence and the affected page.
  - A **before / after preview**: the current live value from WordPress next to the proposed value, with character
    counts and a search-result-style preview labelled "illustration, not how Google will show it".
  - Actions: approve, reject, apply, check again, roll back, each enabled by role and status. The server enforces all
    of them.
  - The event timeline.
- **Entry points.** "Create task" or "View task" on the audit finding panel and on SEO opportunity details, for
  supported rules. Tasks are generated deterministically when an audit run finishes or SEO insights refresh. When a
  finding disappears, the task is marked `no_longer_detected` and nothing is deleted.

## 8. Validation

- **Local WordPress.** `tests/wordpress/docker-compose.yml` runs official `wordpress` + `mariadb` images (free),
  provisioned with WP-CLI:
  - an Editor user and an Application Password;
  - the Asimply Connector;
  - Yoast **or** Rank Math (free, from wordpress.org), one profile each;
  - fixture pages.

  It's opt-in (`npm run test:wordpress`) and stops optional Supabase containers first (7.4 GB RAM).
- **Tests:**
  - **pgTAP:** transitions (every allowed and refused one), version conflicts, the append-only trigger, tenant
    isolation for all three tables, ciphertext unreadable, the privilege inventory.
  - **Unit:** request builder (no redirects, header allow-list, path allow-list), value validation, task generation
    from findings and recommendations, conflict and rollback decisions, verification comparison, crypto context.
  - **Integration against local WordPress:**
    - connect and capability discovery;
    - apply and verify with Yoast, and with Rank Math;
    - a site without an SEO plugin produces manual tasks;
    - a concurrent edit in wp-admin between preparing and applying gives a conflict;
    - an edit after applying makes rollback refuse;
    - a clean rollback;
    - a replayed `operation_id`;
    - a revoked Application Password gives `reauth_required`;
    - a non-Editor user is refused;
    - an HTTP site URL and a redirecting endpoint are refused.
  - **HTTP probes:** another tenant can't read, approve or apply; a viewer can't approve; anon gets nothing.
  - **E2E:** Action Plan states, approval preview, timeline and role-gated buttons, with fixtures (no WordPress), at
    desktop, tablet and mobile.
- Never against a real customer site. Optionally, with your approval: one non-destructive run on a WordPress site you
  own, a single meta description change followed by rollback.

## 9. Delivery

One milestone, two reviewable commits, with a stop between them, as you asked:

1. **M6a: connection and tasks, no writes.**
   - The migration.
   - Generalized crypto.
   - The `outbound` request extension.
   - The `wordpress` Edge Function (connect, test, status, resolve, read current values).
   - Task generation and transitions.
   - Settings → Integrations and the Action Plan with previews and approvals.
   - The plugin's read endpoints.
   - The local WordPress environment.

   **Stop for review.**
2. **M6b: apply, verify, rollback.**
   - The plugin's write endpoint.
   - `actionExecute` and `actionVerify` in Inngest.
   - Rollback.
   - Limits.
   - The full validation in §8 and the docs (status, ADR 0007 "WordPress writes through a connector plugin with
     compare-and-swap").

**Files (new unless marked):**
- `supabase/migrations/2026121909xxxx_action_engine.sql`
- `supabase/tests/action_engine_test.sql`
- `supabase/tests/audit_privileges_test.sql` (edit)
- `supabase/functions/wordpress/` (index, handler, actions)
- `supabase/functions/_shared/wordpress/` (client, schemas, resolve)
- `supabase/functions/_shared/actions/` (generate, transitions, verify)
- `supabase/functions/_shared/crypto/integration-secret.ts`
- `supabase/functions/_shared/outbound.ts` (edit)
- `supabase/functions/inngest/` (edit: register `actionExecute`, `actionVerify`)
- `wordpress/asimply-connector/` (PHP plugin)
- `tests/wordpress/`
- `src/features/actions/` (list, panel, preview, hooks, schemas)
- `src/features/settings/tabs/IntegrationsTab.tsx` (edit)
- `src/features/wordpress/`
- `src/App.tsx` and `modules.ts` (edit: the route leaves `UNAVAILABLE_ROUTES`)
- `tests/*.test.ts[x]` and `tests/security/action-boundary.test.ts`
- E2E specs
- `docs/`

**Risks:**
- Page caches delaying verification (handled by "applied, not verified" and retries).
- SEO plugins changing their meta keys (the plugin reads its version; integration tests per plugin).
- Hosts that block Application Passwords or `/wp-json` (detected by the connection test and shown).
- Adding PHP to the repository.
- RAM on this machine for Docker WordPress beside Supabase.

## 10. Decisions needed

1. **Connector plugin (PHP in this repository).** Required for Yoast and Rank Math writes. The alternative, core REST
   only, can't write SEO fields, which would leave the pilot with no useful executable action. *Recommended: yes.*
2. **Pilot actions.** Only SEO title and meta description. *Recommended: yes.* Image alt text would need a new audit
   rule first.
3. **Approver.** Owner or admin only, with editors able to propose. *Recommended.*
4. **Proposed values.** Written by a person and checked deterministically. No AI until a provider and budget are
   approved. *Recommended.*
5. **Two commits with a review stop after M6a.** *Recommended*, because M6b is the first code that changes a website.

## 11. Approved design and contract (2026-12-12)

Approved: decisions 1–11 of the 2026-12-12 decision summary. Amendments to §2–§9:

**Reuse.** No `action_tasks` table: executable tasks are `seo_tasks` rows with an `action_type`, and their history is
`seo_task_events` (extended). Proposed values may start from a saved AI optimizer suggestion (`seo_ai_suggestions`
with `action_type`); no new AI call. No second task system, no second AI system.

**Approval binding.** An approval is bound to the project, the WordPress connection, the target object
(`post` or `page` id), the field, the before-value hash, the proposed value, the task revision and the approving user.
The server stores a digest of these at approval and recomputes it before every write; any difference refuses the write.
Proposing a new value (or a new before-value) increments the revision and clears the approval. Approvers: owner or
admin, checked in SQL against `organization_members`, not only in the Edge Function.

**Atomic conflict detection at the connector.** `POST /seo` compares and swaps under a per-post, per-field lock
inside WordPress (no separate read-then-write). Every write carries a durable `operation_key`; the connector stores
the first result per key and returns it on replay. A timeout is `uncertain`, never `failed`: the worker reconciles
by reading the field and comparing hashes (new value → applied; old value → retry with the same key; anything
else → conflict).

**Values.** Rejected: empty, over 300 (title) or 1000 (description) characters, HTML tags, control characters,
template-variable syntax (`%%var%%`, `%var%`), identical to the current value. Length outside the guidance ranges and
duplicates of another page's value in the latest audit are **warnings** that need review, never refusals. Unicode is
kept (NFC); values are escaped by WordPress on output.

**Limits.** `organization_usage_limits.max_wp_writes_per_site_day` (default 10, hard ceiling 50) and
`max_wp_rollbacks_per_site_day` (default 10, ceiling 50), counted atomically under a row lock on the connection;
at least one second between writes to one site. Rollbacks have their own counter so recovery stays possible.

**Connector (`wordpress/asimply-connector/`, versioned, installable on its own).** Routes under `asimply/v1` only:
`GET status`, `GET resolve?url=` (parsed locally with `url_to_postid`, own host only, never fetched),
`GET seo?post=&field=`, `POST seo`. Every route: authenticated user, `current_user_can('edit_post', id)` for the
object, post types `post` and `page` only, fields `title` and `description` only (mapped to fixed Yoast or Rank
Math meta keys; no arbitrary keys), supported SEO plugin versions only (unsupported or both active → refuse).
No PHP evaluation, SQL input, filesystem access or outbound requests. The Editor role can edit every post; the
connector narrows what Asimply can do, and the setup guide documents that WordPress itself does not.

**Credentials.** The existing AES-256-GCM code with a separate purpose in the associated data
(`wp-app-password:v1:<connectionId>:<projectId>`); Google ciphertexts unchanged. Never returned, logged, sent to an
AI provider or put in an error. Disconnect deletes the secret and tells the owner how to revoke the Application
Password in WordPress (Users → Profile → Application Passwords).

### 11.1 Ownership

| Area | Owner |
|---|---|
| Migrations `20261221090000+`, pgTAP, `audit_privileges_test.sql`, HTTP probes | M6 backend |
| `supabase/functions/wordpress/`, `_shared/wordpress/`, `_shared/actions/`, `outbound.ts` POST extension, crypto purpose, `seo-ai` task changes, Inngest `wpApply`/`wpVerify`, `wordpress/asimply-connector/`, `tests/wordpress/` | M6 backend |
| `src/lib/api/wordpress*.ts`, `aiSchemas.ts` task fields, `src/features/wordpress/`, `src/features/ai/plan/*`, Integrations tab, M6 E2E specs | M6 frontend |
| `package.json` test list, merges, commits | coordinator |

### 11.2 Task shape (seo-ai `tasks`, `task_create`, and every `wordpress` task action)

Existing fields unchanged. `source` gains `audit_finding`. New fields:

```ts
action_type: 'set_seo_title' | 'set_meta_description' | null   // null: manual task (unchanged behaviour)
execution: null | {
  state: 'needs_value' | 'awaiting_approval' | 'approved' | 'applying' | 'rolling_back' | 'uncertain'
       | 'applied_not_verified' | 'verified' | 'conflict' | 'failed' | 'rolled_back' | 'rejected';
  revision: number;                       // increments on every new proposal
  field: 'title' | 'description';
  wp_object: { type: 'post' | 'page'; id: number } | null;
  before_value: string | null;            // read from WordPress when the value was proposed
  proposed_value: string | null;
  approved_revision: number | null;
  approved_by: string | null;             // display label of the approver
  approved_at: string | null;
  applied_at: string | null;
  verified_at: string | null;
  last_check_at: string | null;
  next_check_at: string | null;
  verify_attempts: number;
  last_observed_value: string | null;     // what the public page showed at the last check
  failure_code: string | null;            // e.g. WP_CONFLICT, WP_AUTH, WP_UNREACHABLE, WP_LIMIT
  failure_message: string | null;
  warnings: { code: string; message: string }[];
  can_rollback: boolean;
}
```

`state` is computed on the server and is the only value the UI uses to label a task. `task_events` items gain
`details: Record<string, unknown> | null` (masked: hashes, HTTP status, codes, observed values; never credentials),
and `event` gains `proposed`, `approved`, `apply_attempt`, `applied`, `uncertain`, `verify_attempt`, `verified`,
`verify_failed`, `rollback_attempt`, `rolled_back`, `conflict`, `error`.

`task_create` gains `{ type: 'finding', findingId }` (findings `metadata.title.*` → `set_seo_title`,
`metadata.description.*` → `set_meta_description`); a saved suggestion with an `action_type` creates an executable
task with that suggestion's text as the first proposal.

### 11.3 `wordpress` Edge Function (POST JSON, Clerk bearer, envelope `{ success: false, error: { code, message } }`)

| Action | Body | Role | Response |
|---|---|---|---|
| `status` | `projectId` | any member | `{ configured, not_configured_reason?, connection, limits }` |
| `connect` | `projectId, username, applicationPassword` | owner, admin | `{ connected, connection, checks }` (nothing stored unless every check passes) |
| `test` | `projectId` | owner, admin | `{ connected, connection, checks }` |
| `disconnect` | `projectId` | owner, admin | `{ disconnected: true, revoke_instructions }` |
| `task_preview` | `projectId, taskId` | owner, admin, editor | `{ current: { value, hash, read_at } \| null, proposed, warnings, wp_object, unsupported_reason? }` |
| `task_propose` | `projectId, taskId, proposed` | owner, admin, editor | `{ task, warnings }` |
| `task_approve` | `projectId, taskId, revision` | owner, admin | `{ task }` |
| `task_reject` | `projectId, taskId` | owner, admin, editor | `{ task }` |
| `task_apply` | `projectId, taskId, revision` | owner, admin | `{ task }` (queued; state `applying`) |
| `task_rollback` | `projectId, taskId` | owner, admin | `{ task }` |
| `task_verify` | `projectId, taskId` | owner, admin, editor | `{ task }` ("Check again") |

`connection`: `{ status: 'active' | 'reauth_required' | 'disconnected', site_url, connector_version, wp_version,
seo_plugin: 'yoast' | 'rank_math' | 'none', seo_plugin_version, seo_plugin_supported, checks, last_checked_at,
connected_at, last_error_code }`. `checks`: `{ id: 'https' | 'domain' | 'reachable' | 'auth' | 'connector' |
'connector_version' | 'capability' | 'seo_plugin', ok, message }[]`. `limits`: `{ writes_per_day, writes_used,
rollbacks_per_day, rollbacks_used }`.

## 12. As built (2026-12-13, local development)

Decisions made during implementation: ADR 0009. Local test environment: `docs/testing/wordpress-local.md`.

**Database** (migrations `20261221090000_wordpress_action_engine`, `20261221090100_wordpress_action_functions`;
applied locally with `supabase migration up --local` after verified backup `20261213T073520Z`; not applied to hosted).
Tables `wp_connections` (one per project; Application Password as AES-256-GCM ciphertext and nonce, associated data
`wp-app-password:v1:<connection>:<project>`), `seo_task_executions` (one per executable task: object, field,
before/proposed values and hashes, revision, approval digest, verification schedule), `wp_write_operations` (durable
operation keys and outcomes). `seo_task_events` gains `details` and is append-only (trigger `TE001`, and no update or
delete privilege even for `service_role`). `organization_usage_limits` gains the two per-site daily limits. Every new
table and function is `service_role` only; browsers reach M6 through the `wordpress` and `seo-ai` Edge Functions.
Transitions: `ai_internal.action_transition_allowed` (one allow-list); every step goes through
`ai_internal.action_step`, which writes the event.

**Server.** `supabase/functions/wordpress/` (actions of §11.3), `_shared/wordpress/` (`values` validation, `digest`
(pinned test vector shared with SQL), `secret`, `client` (connector protocol, zod), `checks`, `execution`, `verify`,
`worker`, `store`/`records`, `transport` (SSRF-safe, own site only, HTTPS only outside local test mode)), Inngest
`wpApply` (claim → compare-and-swap write → finish; backoff 10 s, 1 min, 5 min, 15 min, then uncertain) and `wpVerify`
(public page now, then after 1, 5, 30 and 120 minutes; `unavailable` never counts as a mismatch). The `seo-ai` task
actions return the §11.2 shape; `task_create` accepts findings, saved suggestions and Search Console recommendations
(`weak_metadata`, `metadata_alignment`, `low_ctr` with a page).

**Connector** `wordpress/asimply-connector/` 1.0.0 (PHP, no dependencies; served as a zip at
`/downloads/asimply-connector.zip`, built reproducibly by `scripts/connector-zip.mjs`). Reports `seo_plugin_output`
(ADR 0009 §4). Supported: Yoast SEO 20 to 99, Rank Math 1.0.100 to 1.x; validated with Yoast 29.0 and Rank Math 1.0.284
on WordPress 7.0 and 7.2.

**Frontend.** Settings → Integrations → WordPress (`src/features/wordpress/`: guide, connect form, checks, health,
reconnect, disconnect with revoke instructions); Action Plan task panel (`src/features/ai/plan/`: preview with current
and proposed values side by side, warnings, approve, apply, check again, rollback with confirmation, timeline with
actors); "Create WordPress task" entries on audit findings, saved suggestions and SEO recommendations.

**Validation.** Unit (`tests/wordpress-*.test.ts`), pgTAP (`supabase/tests/wordpress_action_engine_test.sql`, 118),
HTTP probes (`tests/security/wordpress-boundary.test.ts`), live browser workflow against both plugins
(`tests/e2e/live/wordpress-workflow.spec.ts`). Results: `docs/DEVELOPMENT_STATUS.md`.

**Not validated live** (covered by unit and database tests with a scripted connector): a cached public page that shows
the new value only later, a lost reply after WordPress saved, the daily limits, and HTTPS WordPress sites. No real
website was written to.
