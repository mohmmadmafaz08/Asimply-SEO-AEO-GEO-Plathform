# M7 Continuous Search Intelligence and Performance Monitoring (as built)

Date: 2026-12-13. Status: built for local development. ADR: `docs/adr/0010-performance-monitoring.md`. Local
validation: `docs/testing/monitoring-local.md`.

M7 keeps Google Search Console data current on a schedule. On each new final day it compares the latest week with the
week before, and it raises an alert when a change is large, consistent and backed by enough data. People investigate
alerts, track their status and turn them into Action Plan tasks. M7 never changes a website, never claims a cause and
never predicts rankings.

Out of scope, and not started: Algorithm Intelligence (update timelines), competitors, AEO, GEO, reports, billing,
email or push notifications.

## 1. What reuses what

| Need | Reused | Added |
|---|---|---|
| Data | `gsc_daily`, `gsc_rows`, `gsc_fetch_days` (M5), the sync worker and its checkpoints | evaluation after every successful sync |
| Schedule | `seo-gsc-sync` Inngest function (retries 3; one sync per project, two at a time) | `seo-gsc-schedule` cron (`17 * * * *`), `seo_monitoring_due` |
| Connection health | `gsc_connections.status` (`reauth_required` on revoked authorization) | schedule pauses; history kept |
| Evidence | URL Inspection results, audit findings, M6 task executions | stored in the event at detection |
| Explanation | `seo-ai` (Gemini free tier, three gates, daily limits, validation) | kind `event`, `validate-event.ts` |
| Tasks | `seo_tasks`, `seo_task_create` (dedup), Action Plan UI | source `performance_event`, manual task |

## 2. Synchronization

- **Scheduled.** Every hour the cron asks `seo_monitoring_due(20)` which projects are due and enqueues a `scheduled`
  sync for each (`seo_create_sync_run`). A project is due when all of these hold:
  - its connection is `active`, has a property, and the project is verified and not archived;
  - monitoring is enabled (the default);
  - no sync is queued or running;
  - no sync succeeded and no scheduled sync started within the frequency (daily 22 h, every 3 days 70 h, weekly 166 h);
  - the project has had fewer than 12 runs in 24 h, and its organization fewer than 10 scheduled runs in 24 h.
- **Incremental and final only.** The M5 worker fetches only missing or not-yet-final days, with checkpoints and
  bounded retries. Days Google has not finalized are never stored as final.
- **Manual.** The existing "Synchronize now" button. "Re-evaluate now" (at most once per 2 minutes; `429
  MONITORING_RECENTLY_EVALUATED`) re-runs the rules on stored data without calling Google.
  - The interval is claimed atomically by `seo_monitoring_reserve`: one insert-or-update, so of simultaneous requests
    exactly one gets a token. It is also refused while any evaluation, including one after a sync, is younger than
    the interval.
  - A failed evaluation gives its own reservation back (`seo_monitoring_release`, by token) so the person can retry
    at once. A reservation left by a crash expires after the interval.
- **Organization limit at creation.** `seo_create_sync_run` counts scheduled runs per organization under a
  per-organization advisory lock and refuses the 11th in 24 hours (`SL002`). The scheduler treats `SL002` like a
  project at its limit and skips it.
- **Revoked authorization.** The worker marks the connection `reauth_required`. The schedule then skips the project,
  and collected data, alerts and history stay readable. Reconnecting resumes the schedule.
- **Freshness.** `seo_monitoring_status` reports:
  - the last final day;
  - the expected final day: today in Pacific time minus 3 days;
  - the lag, and a state: `current` up to 2 days behind, otherwise `delayed`, or `none`;
  - the last successful and the next due sync.

## 3. Rules (`monitor-v1`, `supabase/functions/_shared/seo/monitoring/`)

Deterministic. The same inputs always give the same events.

- **Windows.** The current period is the latest 7 final days. The baseline is the 7 days before it, so both cover the
  same weekdays. A 28-vs-28-day check sets `persistence` to `sustained_28_days` or `this_week`.
- **Subjects.** The site, then pages and queries from `gsc_rows`, but only when every day of both windows was fetched
  without truncation. A missing row on a fetched day counts as zero.
- **Outcomes.**
  - `no_data`: nothing collected.
  - `insufficient_history`: fewer than 14 final days.
  - `incomplete_data`: a day is missing in either window. Missing days are never filled or treated as zero.
  - `evaluated`.
- **A change is an event when all of these hold:**
  - the relative change is at least `change_ratio` (default 0.25);
  - the absolute change is at least the floor: clicks 5, impressions 50, CTR 0.5 points, position `position_change`
    (default 2);
  - the change points the same way on at least 5 of 7 days compared with the same weekday;
  - the volume minimums hold, per metric:
    - clicks: a decline needs 20 baseline clicks for the site and 10 for a page or query; an improvement needs as
      many current clicks;
    - impressions, CTR and position: 200 impressions for the site and 100 for a page or query, in both weeks for CTR
      and position.
- **No percentage without a baseline.** CTR and position are not computed without impressions. A zero baseline gives
  no percentage. Position has no percentage.
- **Severity.** For position, the cut-offs are 3× and 2× `position_change`.
  - high: a change of at least 50% (or 3× for position), or at least 35% (2×) that also holds over 28 days;
  - medium: at least 35% (2×), or any detected change that holds over 28 days;
  - low: otherwise.

  `severity_basis` states the reason in words.
- **Thresholds.** Editors can override them within fixed bounds. Invalid values are ignored, and the values used are
  stored with each evaluation.
- **Identity and deduplication.** `fingerprint = sha256(major rule version | scope | subject key | metric | direction)`.
  - A repeated detection updates the active event; it never opens a second one.
  - When a complete evaluation no longer finds the change, the event becomes `cleared`, and it is detected again if
    the change returns.
  - At most 40 events are opened or updated per evaluation: site events first, then monitored subjects, then by
    severity.
- **Out-of-order completion.** An evaluation takes a generation (`seo_monitoring_begin`, a sequence) before it
  loads its inputs, and stores it with its result. Under the project lock, `seo_store_monitoring` refuses a result
  whose generation is older than the stored one, or whose data ends before the stored data. A refused result returns
  `stale: true` and changes no event, occurrence, clearing or state. This covers:
  - two evaluations of the same period: the one that started later wins;
  - changed settings: the later evaluation read the new thresholds;
  - legitimate re-evaluation: a new generation is accepted.

  A later start that loaded older data is also refused; the evaluation after the next sync brings it up to date.
- **Versioning.** Bump `MONITOR_RULE_VERSION` (`thresholds.ts`) on any rule, default, window or severity change. Its
  major part enters the fingerprints, so a major bump starts new events. Old events keep their version.

## 4. Persistence (migrations `20261222090000`, `20261222090100`, `20261222090200`)

| Table | Purpose | Browser access |
|---|---|---|
| `seo_monitoring_settings` | enabled, frequency, threshold overrides | none (reads via `seo_monitoring_status`) |
| `seo_monitoring_state` | latest evaluation per project (outcome, windows, counts, thresholds used, generation) | none (`generation` not granted) |
| `seo_monitoring_reservations` | manual evaluation reservation per project (token, time) | none |
| `seo_performance_events` | one row per fingerprint: values, change, severity, status, condition, raw `evidence` (service only), masked `evidence_display` | none (reads via RPCs) |
| `seo_performance_event_history` | append-only: detected, cleared, redetected, status, task_created; actor and note | none |
| `seo_monitored_pages` | pages a team watches (50 per project, `ML001`) | members select listed columns; editors insert/delete |
| `seo_saved_keywords` (+`topic_group`, `target_page_key`) | topic groups and target landing pages | editors update those two columns |

Every table has RLS and a cross-organization test. Writer functions are `service_role` only:
`seo_store_monitoring`, `seo_save_monitoring`, `seo_event_set_status`, `seo_event_task_created`,
`seo_monitoring_due`, `seo_monitoring_inputs`, `seo_event_investigation`, `seo_event_ai_evidence`,
`seo_monitoring_begin`, `seo_monitoring_reserve` and `seo_monitoring_release`. Status changes and
settings are re-checked for the editor role inside SQL (`MS001`).

Browser reads are security-invoker RPCs under RLS, listed in `audit_privileges_test.sql`:
- `seo_monitoring_status`;
- `seo_events`, with filters, the default view New and Investigating, and cursor pages;
- `seo_event`, which returns the masked evidence, and history with the actor shown as `asimply`, `you` or `member`;
- `seo_monitored`.

Members never see the raw evidence, the original URLs with query strings, or other users' identities.

**Boundary for Algorithm Intelligence.** Events carry dates, metric, scope and version, and nothing about causes. A
future module can read events and add its own timeline next to them without changing these tables.

## 5. Evidence and investigation

At detection the engine stores the event's evidence:
- the rule in words and the baseline;
- daily values against the same weekday;
- the 28-day check;
- the top contributing pages, queries, devices and countries (both sides);
- URL Inspection results for affected pages;
- audit findings on them;
- website changes recorded by M6 in or just before the period.

It also stores 1–6 deterministic investigation steps (`steps.ts`). They suggest what to check and never name a cause.

The drawer shows the evidence separately from the optional AI explanation. It always states: "The evidence shows what
changed and where, not why."

## 6. AI explanation (optional)

`seo-ai` kind `event`, prompt `ai-v3`. It runs only on a person's request, through the M5 gates and limits. The input is
the masked event evidence. The validator (`validate-event.ts`, `claims.ts`):
- removes causes stated as fact, and external causes Asimply cannot observe (algorithm updates, competitors);
- removes figures that are not in the evidence;
- requires hypotheses to be hedged and referenced.

The answer carries the "AI-generated" label, the model and the date.

**Limits of the validator.** The causal-claim filter and the hedging check are heuristic safeguards. They work from
wording patterns and from figures found in the evidence. They are not proof that every generated explanation is
factually correct or free of an implied cause. The stored deterministic evidence and investigation steps are the
source of truth, and the explanation is shown apart from them.

## 7. Alerts, status and tasks

- **Statuses.** New, Investigating, Resolved, Ignored. Every change is stored in the history with the actor and an
  optional note; a request with the same status changes nothing.
- **Condition.** `active` or `cleared` is the engine's view, independent of the status. A resolved alert that is
  detected again keeps its status and gains a history entry.
- **Tasks.** "Create investigation task" calls `seo-ai` `task_create` with `{type:'event', eventId}`.
  - The server builds the task from the stored event: title, steps, rationale, evidence and priority from severity.
  - It is deduplicated per event, has source `performance_event`, and is manual: nothing is written to the website.
  - The first task moves a New alert to Investigating, and the alert links to the task and back.

## 8. Frontend (`src/features/seo/monitoring/`, tab `/seo/monitoring`)

The Monitoring tab has the following parts:
- the status panel: freshness, schedule, last evaluation, re-evaluate, and settings with defaults and bounds;
- the alert list: Open, Resolved, Ignored and All with counts, paged;
- monitored keywords grouped by topic, with notes where the target page is not the top landing page;
- monitored pages.

The alert drawer has the figures, how it was detected, the daily table, evidence, "Needs investigation", the AI
explanation, tracking and the history. Elsewhere in SEO:
- the open-alert count is shown on the tab;
- the Overview links to open alerts;
- page details have "Monitor this page";
- the range bar has a custom range of up to 365 days.

All of it is labelled "Measured · Google Search Console". Position is called "average position", never a rank.

## 9. Known limitations

- Validated live only on one real property, which has no impressions (the zero-traffic path). Detection, the alert
  lifecycle and tasks were validated on synthetic, labelled data (`docs/testing/monitoring-local.md`).
- No email or other notification channel; alerts are in-app only.
- Severity is based on relative change. Near the volume minimums, a small site can get a "high" alert from about 20
  clicks.
- Contributors use the top rows Google returns. For very large sites, query and page events are skipped when Google
  truncates a day.
- Scheduling depends on the Inngest cron. Nothing is deployed.
- The AI explanation's causal-claim and hedging checks are heuristics (§6), not a guarantee of correctness.
- Out-of-order safety and the creation limits are proven by pgTAP and by parallel HTTP requests against the local
  stack. They are not proven under production load.
