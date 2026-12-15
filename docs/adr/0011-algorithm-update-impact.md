# ADR 0011: Algorithm update impact from official announcements and deterministic rules

Date: 2026-12-14. Status: accepted for local development.

## Context

Users want to know whether a Google algorithm update affected their site and what to do. The risks are fabricated
announcements, false causal claims ("the update penalised you"), and conclusions from incomplete or seasonal data.

## Decision

1. The only source of updates is Google's official Search Status Dashboard feed. Updates are stored once, globally,
   with revisions; no tenant data is stored with them.
2. Impact is computed per project by deterministic, versioned rules (`impact-v2` since 2026-12-15) on final Search Console data only,
   comparing equal, weekday-matched windows before and after the rollout and excluding the rollout. It reuses the M7
   materiality rules and thresholds. Missing days give insufficient data; ongoing or recent updates are pending.
3. Outcomes are classes, never scores. The assessment states what changed around an update, never that the update
   caused it. Investigation items are graded (observed, supported, possible, insufficient); unmeasured factors are
   listed as such.
4. Recovery recommendations are deterministic and become ordinary Action Plan tasks; no new task system and no
   automatic website change. Only M6 title and meta description actions are executable, behind approval.
5. AI advice is optional, on request, validated on the server, and never the source of truth.

## Consequences

- Bump `IMPACT_ENGINE_VERSION` on any window, threshold, class or recovery rule change.
- Bump `PROMPT_VERSION` on any recovery prompt, schema or validation change (`ai-v5` since M9).
- Sites without traffic or history get honest "insufficient data" results rather than estimates.
- Overlapping updates and seasonality are reported, not corrected for.
