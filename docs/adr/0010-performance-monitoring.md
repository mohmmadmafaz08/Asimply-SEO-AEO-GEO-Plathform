# 0010 — Performance monitoring: deterministic weekly rules, stored evidence, no attributed causes

Date: 2026-12-13. Status: accepted. Design as built: `docs/architecture/m7-search-monitoring.md`.

## Context

M7 turns Search Console data into alerts that people act on. Search Console data has these properties:
- it arrives about three days late;
- it follows strong weekday patterns;
- it is sparse for small sites;
- it sometimes has missing or truncated days.

A naive day-over-day or z-score rule would therefore raise alerts for weekends, noise and gaps. Users will also ask why
a change happened. Asimply cannot observe Google's ranking systems or competitors, so any stated cause would be a guess
presented as fact.

## Decision

1. **Rules, not models.** Rules `monitor-v1` compare the latest 7 final days with the 7 before them, so both weeks have
   the same weekdays. A change must pass four checks:
   - a relative threshold;
   - an absolute floor;
   - consistency on at least 5 of 7 days compared with the same weekday;
   - volume minimums.

   A 28-day check marks persistence. The thresholds are bounded and editable per project, and the rule version is
   stored with every event. No statistical significance is claimed.
2. **Incomplete data is never evaluated.** A missing day in either window gives `incomplete_data`, never a zero. Pages
   and queries are evaluated only when every day was fetched without truncation.
3. **One event per fingerprint.** `sha256(major version, scope, subject, metric, direction)` identifies an event.
   - A repeated detection updates it and never opens a second one.
   - A complete evaluation without the change clears it; a return detects it again.
   - The status (New, Investigating, Resolved, Ignored) belongs to people and is independent of the engine's
     condition. Every change is appended to the history.
4. **Evidence is captured at detection and kept.** The event stores what the rule saw: the figures, daily values,
   contributors, inspections, audit findings and recorded website changes. A later sync or a deleted page does not
   rewrite why an alert was raised. Members read a masked copy only.
5. **Evidence and explanation stay apart; causes are never attributed.**
   - The deterministic steps suggest what to check.
   - The optional AI explanation goes through a validator that removes causes stated as fact and external causes
     Asimply cannot observe. The validator is a heuristic safeguard (patterns for causal wording and hedging, and a
     check that figures appear in the evidence), not proof that an explanation is correct. The stored deterministic
     evidence remains the source of truth.
   - The UI states that the evidence shows what changed, not why.
6. **Scheduling reuses the M5 sync.** An hourly cron asks the database which projects are due, with limits per
   project and per organization. `seo_create_sync_run` enforces both limits again where runs are created, so
   overlapping scheduler ticks cannot exceed them. Evaluation runs after every successful sync. A revoked
   authorization pauses the schedule and keeps all history.
7. **Out-of-order evaluations never overwrite newer ones** (migration `20261222090200`). Each evaluation takes a
   generation before it loads its inputs, and the store refuses an older generation or older data under the project
   lock. Manual re-evaluation claims a reservation atomically instead of checking a timestamp first.

## Consequences

- Fewer, more reliable alerts. Short or noisy changes and brand-new sites produce none, and the outcome says why.
- Changing a rule needs a version bump. A major bump starts new events rather than silently changing old ones.
- Alerts from a week of change can reverse; persistence and the clearing behaviour make that visible instead of
  hiding it.
- A future Algorithm Intelligence module can put dated external events next to performance events without changing
  them; M7 itself links no event to an external cause.
