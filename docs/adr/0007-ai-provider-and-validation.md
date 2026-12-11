# 0007 — AI provider: one server adapter, local-only free tier, server-side claim validation

Date: 2026-12-10. Status: accepted for local development (M5 AI Intelligence). Details:
`docs/architecture/m5-ai-intelligence.md`.

## Context

M5 AI Intelligence adds:
- a business SEO summary;
- a project-aware Copilot;
- an on-page optimizer;
- a keyword and content strategy;
- an action plan.

The approved spend is ₹0, so the only provider available is the Gemini free tier. Its terms allow the provider to use
submitted content to improve its products. The owner authorized sending only sanitized, non-confidential data from
the owner's own Mafaz Studios demonstration project, for local development. Customer projects, personal or
confidential information and credentials are excluded. The restriction must be enforced on the server, not by the UI
or by environment naming.

Language models also produce plausible but unsupported claims, and citing a valid evidence id does not make a
sentence true.

## Decision

1. **One provider adapter on the server** (`_shared/ai/provider.ts`, Gemini in `gemini.ts`).
   - The adapter requests structured JSON output against a zod-derived schema.
   - It reports tokens and maps errors to a small set of codes.
   - There is no automatic fallback to another provider, model or tier.
2. **The free tier is local-only, with three independent gates:**
   - an environment switch;
   - a local `SUPABASE_URL` host;
   - a per-project `ai_project_authorizations` row that only `service_role` can write.

   A paid tier does not exist in code. Any other tier value is blocked.
3. **Limits instead of a currency budget.**
   - Free-tier calls cost nothing, so the organization's AI budget is a request limit: 10 attempts per project and
     20 per organization per rolling 24 hours.
   - Limits are enforced atomically in Postgres under a per-organization advisory lock. Retries count.
   - Tokens are logged per generation. Cost in currency becomes a release gate with any paid tier.
4. **Explicit user action only.** Nothing is generated on page load.
   - Identical inputs are served from the cache.
   - A request for the same input already in flight is refused.
5. **The model proposes; the server validates.**
   - References must name evidence items.
   - Sentences stating unavailable metrics, guarantees, invented credentials or figures absent from the evidence are
     removed.
   - Proposed website copy with any such problem, or with HTML, is rejected.
   - Basis labels can only be downgraded to what the evidence supports. Items that lose a required part are withheld,
     with the reason recorded.
   - Current page values always come from the audit, never from the model.
6. **No website writes.** Saved suggestions carry a structured `action_type` for a future integration (M6). Action
   Plan completions by a person are "done, not verified".
   - `verified` is reserved for integration completions re-checked on the live page.
   - No integration transition exists yet.

## Consequences

- AI is unavailable on any hosted environment until a paid or enterprise tier and its data-use terms are approved.
  The UI shows the honest "not configured" or "blocked" state.
- Claim checks are heuristic. They reduce, but cannot eliminate, unsupported statements. Every result is labelled
  AI-generated and shows the model, date, prompt version, evidence and limitations.
- Any change to prompts, output schemas or validation must bump `PROMPT_VERSION`. It is part of the cache key.
- Free-tier availability (503 overload) and first-use schema compilation latency are outside our control. Failures
  are shown, never hidden, and the server still counts each attempt against the limits.
