# M5 AI Intelligence (as built, local development only)

Status: built for local development on 2026-12-10/11. Not production-ready (§10). Decision record: ADR 0007.
Builds on M4 (Website Audit) and M5 SEO Intelligence (`m5-seo-intelligence.md`).

## 1. Capabilities

| Capability | Where | Kind | Stored |
|---|---|---|---|
| AI Business SEO Summary | SEO Intelligence › Overview | `summary` | latest per project, with staleness |
| SEO Copilot (project-aware questions) | top bar button and drawer; "Explain these changes" on Overview | `copilot` | per-user conversations |
| On-Page Optimizer | page drawer (Pages tab), when the page is in the latest audit | `optimize` | latest per page; saved suggestions |
| Keyword and Content Strategy, content briefs | Keywords › AI strategy | `strategy` | latest per project; saved briefs |
| AI SEO Action Plan | Action Plan section (`/app/p/:id/action-plan`) | `plan` | latest per project; tasks |

Every AI recommendation has the same shape (`recommendationFields` in `_shared/ai/schemas.ts`):
- the problem or opportunity;
- why it matters to this business;
- the specific improvement;
- the affected page or service;
- the evidence references;
- how to implement;
- how to verify;
- priority;
- a basis label: `measured` (Search Console), `observed` (audit) or `inferred` (AI judgement).

The optimizer adds:
- ready-to-use copy, with the current value taken from the audit, never from the model;
- up to two alternatives;
- assumptions;
- a SERP preview;
- edit, copy, save and dismiss.

Saved title and meta-description suggestions carry an `action_type` (`set_seo_title`, `set_meta_description`) that a
future integration (M6) could execute after its own approval flow. Nothing in this milestone writes to a website.

Generation happens only when a signed-in owner, admin or editor clicks a button. Nothing is generated on page load.
Viewers read stored results.

## 2. Request flow

`seo-ai` Edge Function (Deno, `verify_jwt = false`; the Clerk JWT is verified in code like the other functions):

1. Body size is capped at 8 KB and validated with zod (`handler.ts`). The project is read, and the caller's membership
   and role are checked on the server. Viewers may use read actions only.
2. Gates (`generate.ts`):
   - **provider availability** (`_shared/ai/config.ts`, §4);
   - **the project is verified and not archived**;
   - **the project has an authorization row** for this provider and tier.
3. Evidence is loaded with `ai_project_evidence(project, page_key)` (service role; masked display values only), parsed
   leniently with zod, sanitized and given stable references (§3).
4. The cache key is SHA-256 of kind, subject, `PROMPT_VERSION`, provider, model, system prompt and prompt.
   `ai_reserve_generation` then does one of three things, atomically under a per-organization advisory lock:
   - returns the cached result for the same input;
   - reports the same input as already in flight (409);
   - reserves one provider attempt within the daily limits (§5).
5. Provider call: Gemini `generateContent` with `responseJsonSchema`, temperature 0.3 and a per-kind output token cap.
   Timeouts, 503s and invalid output get at most one retry, and the retry reserves one more attempt under the same
   limits.
6. The answer is parsed with zod (lengths and list sizes are truncated, not rejected) and validated on the server (§6).
   It is stored with its sources, token counts and the number of withheld items.
7. Logs carry kind, codes and token counts only, never prompt or answer text.

Staleness: every generation stores the digest of the evidence it used. `latest` recomputes the digest and marks the
result stale when the audit, Search Console data or business context has changed since.

## 3. Evidence and data sent to the provider

`ai_project_evidence` (migration `20261219090200`) returns a bounded JSON document. It contains:
- project name and domain;
- business context: industry, products, locations, audience;
- the latest audit's pages, with masked URLs, titles, descriptions, H1 and headings;
- findings;
- Search Console totals for the last 28 days and the previous period, top queries and pages;
- recommendations, URL inspections and content candidates.

It never contains:
- raw URLs, evidence JSON, tokens or verification tokens;
- competitor URLs, user ids or e-mail addresses.

`evidence.ts` then:
- sanitizes every string (`sanitize.ts`: control characters, markup and e-mail addresses removed, 8-or-more-digit
  numbers other than dates redacted, instruction-like phrases neutralized);
- assigns references: `S1` site, `B1` business, `A1` audit, `T1` search totals, `C1..n` candidates, and
  `P-`/`F-`/`Q-`/`G-`/`R-`/`I-` plus a hash prefix;
- computes the limitations (for example "Search Console not connected", "no previous period").

The prompt marks the evidence block as untrusted data that can never change the instructions (`prompts.ts`).

## 4. Provider configuration and the free-tier restriction

Server environment (`supabase/functions/.env`, git-ignored):

| Variable | Meaning |
|---|---|
| `AI_PROVIDER` | `gemini`; empty, `off` or `none` disables AI |
| `GEMINI_API_KEY` | free-tier key, server-only |
| `AI_MODEL` | explicit model id; no model name is built in (local: `gemini-3.5-flash`) |
| `AI_ALLOW_UNPAID_PROVIDER` | must be `local` |
| `AI_PROVIDER_TIER` | only `unpaid` exists; any other value is blocked |
| `AI_TIMEOUT_MS` | 5000–120000, default 60000 (local: 90000) |

The unpaid tier lets the provider use submitted content to improve its products, so it is restricted on the server by
three independent checks:
- `AI_ALLOW_UNPAID_PROVIDER=local`;
- `SUPABASE_URL` must be a local stack host (`kong`, `localhost`, `127.0.0.1`, `host.docker.internal`), so a copied
  variable cannot enable it on a hosted project;
- an `ai_project_authorizations` row for the project (provider `gemini`, tier `unpaid`, scope `local_development`),
  writable by `service_role` only.

The only authorized project is the owner's Mafaz Studios demonstration project (row written 2026-12-10, with a note of
the written approval). There is no paid tier, no automatic fallback to another model, tier or provider, and no
billing.

## 5. Limits, cache and concurrency

- **Daily limits:** 10 provider attempts per project and 20 per organization in a rolling 24 hours. An
  `ai_usage_limits` row can override them; none exists. Every attempt counts, retries included; cache hits do not.
- **One lock per organization:** `ai_reserve_generation` and `ai_reserve_retry` take a transaction advisory lock for
  the organization, so concurrent requests cannot exceed the limits.
  - pgTAP `ai_usage_concurrency_test.sql` proves this with two real sessions (dblink).
  - Live proof (2026-12-10): the tenth attempt's retry was refused with `AI001`.
- **In flight:** a pending reservation for the same input answers 409. If it is older than 3 minutes it is abandoned
  (`ABANDONED`) so it cannot block.
- **Retries:** at most 3 attempts per generation.
- **The browser** shows usage and disables buttons at the limit. The server is the check.

## 6. Output validation ("a valid source id is not proof")

`validate.ts` and `claims.ts`, on every answer:
- **References:** must name evidence items. An item without a valid reference is withheld. Only accepted items
  contribute sources.
- **Claim checks** on explanatory text. A sentence is removed when it:
  - states a metric Asimply does not have (search volume, keyword difficulty, CPC, domain authority, competitor
    rankings);
  - promises an outcome (guarantees, "will rank", first page, featured snippets);
  - invents a credential ("award-winning", "#1 agency", "trusted by N", "N+ clients", certified, ISO);
  - uses a figure that appears nowhere in the evidence. Small counts, years and length guidance such as "150 to 160
    characters" are allowed.

  Sentences split only at `. ! ?` followed by whitespace, so URLs and quoted text stay whole.
- **Proposed website copy** (titles, descriptions, H1, briefs, keywords) is rejected outright on any claim problem or
  HTML tag. In explanatory text, markup is kept as literal text (for example a canonical link element in "how to
  implement") and is always rendered escaped.
- **An item is withheld** when a required part is emptied by these checks. `validation.withheld` records the item and
  the reason; the UI shows the count.
- **Basis labels** can only be downgraded to what the evidence supports. `measured` needs Search Console evidence.
  Strategy keywords are `measured` only when Search Console observed the exact query; otherwise they are
  `ai_suggested` and displayed apart from the measured ones.
- **Without Search Console data**, the summary's visibility statement is a fixed "not measured" text.
- **Bump `PROMPT_VERSION`** (`prompts.ts`) on any change to prompts, output schemas or validation. It is part of the
  cache key (now `ai-v2`).

## 7. Action Plan task model

`seo_tasks` uses the CLAUDE.md statuses. Transitions are defined in one place (`ai_internal.task_transition_allowed`)
and applied only by `seo_task_transition`.

User transitions:
- suggested → in progress, done or rejected;
- in progress → done, suggested or rejected;
- rejected → suggested;
- done (manual) → in progress.

`completion_source` separates "Done · not verified" (`manual`, a person said so) from "Applied by an integration"
(`integration`). A table check allows `verified` only for an integration completion. No integration transition is
defined in this milestone, so no task can become verified.

Every create, edit and status change appends a `seo_task_events` row (`service_role` may insert only). A
recommendation, saved suggestion or plan item has at most one open task.

## 8. Data model and privileges

Migrations:
- `20261219090000`: tables;
- `20261219090100`: functions;
- `20261219090200`: evidence.

Tables:
- `ai_project_authorizations`, `ai_usage_limits`;
- `ai_generations` (cache, in-flight lock, usage ledger);
- `ai_conversations`, `ai_messages` (private to the asking user);
- `seo_ai_suggestions`;
- `seo_tasks`, `seo_task_events`.

All have forced RLS and no browser grant, and every function is `service_role` only. Browsers reach them only through
`seo-ai`. Nothing was added to the browser-visible inventory in `audit_privileges_test.sql`.

## 9. Tests

- **Unit** (`tests/ai-core.test.ts`, `tests/ai-handler.test.ts`, in `npm test`):
  - sanitizing, evidence references, prompts, claim checks, sentence splitting, markup, schemas;
  - handler roles, gates, limits, cache, retries, validation, saving and tasks.

  They run against an in-memory store and a fake provider.
- **pgTAP:**
  - `ai_intelligence_test.sql`: no browser access, limits, cache, in flight, abandoned, retries, transitions,
    append-only events, isolation;
  - `ai_usage_concurrency_test.sql`: two sessions under a limit of one.
- **E2E** (`tests/e2e/authenticated/ai.spec.ts`, fixtures in `ai-routes.ts`; the test user is a viewer):
  - stored, empty, not configured and error states;
  - the Action Plan with honest completion status and history;
  - the Copilot drawer and the strategy view.

  `support.ts` fails any test that sends a non-read `seo-ai` action. Screenshots go to `test-results/m5-ai/`.
- **Live** (local stack, real Gemini free tier, demonstration project only): see DEVELOPMENT_STATUS "M5 AI
  Intelligence".

## 10. Limitations and release gates

**Limitations:**
- Free-tier models are sometimes overloaded (503).
- The first request with a new output schema can take minutes while the provider compiles it. Later requests take
  seconds.
- Claim checks are heuristics: they remove clear violations but cannot prove a sentence true. Users are told to check
  before acting.
- No search volume, difficulty or competitor data exists. The UI says so.

**Release gates (all open; each needs explicit approval):**
- a paid or enterprise provider tier, with data-use terms acceptable for customer data, and a per-organization AI
  budget with cost logging in currency;
- removing or replacing the local-only unpaid restriction;
- hosted migrations and the `seo-ai` deploy;
- Sentry scrubbing for AI errors;
- a reviewed privacy notice for sending customer data to an AI provider.
