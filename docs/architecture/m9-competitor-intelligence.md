# M9 Competitor Intelligence (as built)

Local development only. Decision record: ADR 0012. Local validation: `docs/testing/competitors-local.md`.

## 1. What it does

Add up to five competitors → read their public pages → compare with the project's own website and business context →
review opportunities with evidence → create a task in the Action Plan → see what changed at the next reading. It needs
no Search Console data, so it works for a new business.

## 2. Flow and code

```
Competitors page ─ competitors Edge Function ─ competitor_* functions (service role, role re-checked in SQL)
                          │ event competitors/analysis.requested
                          ▼
Inngest competitor-analysis ─ per website: home → sitemap → pages-1..10 → save ─► compare ─► finish
                          ▼
members read masked results through competitor_overview, _report, _site, _change_list, _context (security invoker, RLS)
```

| Part | Where |
|---|---|
| Address rules, limits, request gate, resumable crawl, page selection | `supabase/functions/_shared/competitors/` |
| Comparison rules | `_shared/competitors/analysis/` |
| API (add, update, remove, analyse, schedule, decisions, reviews) | `supabase/functions/competitors/` |
| Worker and daily schedule | `supabase/functions/inngest/competitor-functions.ts` |
| Tables, writers, reads | migrations `20261226090000`, `20261226090100` |
| Screens | `src/features/competitors/` (Overview, Competitors, Comparison, Opportunities, Changes) |

## 3. Reading a website

- Limits per website (`limits.ts`): 11 pages, 30 requests, 90 s, one request at a time, at least 1 s apart (longer if
  robots.txt asks), 2 MB per page, 3 sitemap files. Limits per project: 1 active run, 60 s between runs, 6 runs per
  project and 20 per organization in 24 hours, enforced in SQL under locks. Readings younger than 12 hours are reused
  unless the user asks to read again.
- robots.txt is checked for every page and redirect hop, and an unreadable file stops the reading. Every hop is resolved
  and checked again by the pinned outbound client (public addresses only, same host or its www/apex counterpart).
- Pages are chosen in a fixed order: first pages whose address names one of the project's services, then service,
  pricing, about, case study, FAQ, industry and other pages. Page sitemaps are read before post sitemaps.
- **Durable steps.** An Edge Function may use about two seconds of CPU. On 2026-12-15 one real website needed up to 4 s
  and the first real run failed. Each website is now read in steps of one page (`progress.ts`); the request budget,
  delay, deadline and fetched robots.txt files pass from step to step. A test replays the steps and expects the same
  requests and snapshot as an uninterrupted crawl.
- Stored per page: title, description, headings, questions, schema types, declared places, word count and similar facts.
  Page text is not stored.

## 4. Comparison rules (`compete-v2`)

- *Topics.* Own page, mentioned, not seen, or not known. "Not seen" refers to the inspected pages. On the project's own
  website the rules also use the latest full Website Audit when there is one.
- *Positioning.* Quotes from the homepage, and facts read from the pages. Readings inferred by a rule are listed apart,
  with the rule. Trust statements are the website's own claims, not checked.
- *Questions and keyword suggestions.* Words from competitor headings that match the business context. Labelled as
  inferred, never as keywords a competitor ranks for. They use the existing intent rules and saved keywords (source
  `competitor`).
- *Technical.* The same checks on the same size of sample: pages that pass, of pages read. No score.
- *Opportunities.* Stable keys, so a decision survives the next comparison. Each has evidence, relevance, action,
  priority reason, verification and limits. Competitors marked "little overlap" never create one.
- *Changes.* Only pages read both times are compared. A page is reported as unavailable only when it answered 404 or
  410. `sitemap_removed` says that a page left the sitemap and may still exist.

Every comparison is stored with a generation from `seo_monitoring_begin`, so an older analysis cannot replace a newer one.

## 5. Integration

- Opportunities become `seo_tasks` (source `competitor`), deduplicated by key. Only the M6 title and meta description
  actions on the project's own pages are executable, with approval.
- The alert detail (M7) and update investigation (M8) list competitor changes of the same period, with the statement
  that this is no explanation and that the competitor's search results are unknown.
- AI strategist: `seo-ai` kind `competitive`, prompt `ai-v5`. Website text is passed as quoted, masked evidence and is
  never an instruction; the server checks each claim, drops unsupported figures and refuses copied passages.
- A refresh can be weekly or monthly per project. It is off until an editor turns it on.

## 6. Validation (2026-12-15)

- *Synthetic* (`.example` websites): two readings, 5 changes, 16 opportunities; a website blocked by robots.txt; every
  screen in light, dark, 820 and 390 px.
- *Real public websites*, through the app: mafazstudios.netlify.app (own, 1 page, no sitemap) against appinventiv.com,
  simform.com and intellectsoft.net (up to 11 pages each; in the last run appinventiv.com reached the 90 s limit after 9). The first attempt failed on the CPU limit. Two later runs completed
  in about three minutes. They also exposed and led to fixes for: post sitemaps used up the file limit, so no service
  page was read; long addresses containing "cost" or "support" counted as pricing or FAQ pages; a UI/UX page also
  appeared as a separate topic.

## 7. Known limits

- English word lists decide page kinds, audiences and topics. Pages built only in the browser show little text.
- The "Says it is for" row lists every sentence that looks like an audience statement and can be long.
- A step can still be ended by the CPU limit when its worker is already busy. It is repeated up to three times; in the
  last real run this happened twice and the run completed.
- A slow website can reach the 90 s limit before all chosen pages are read; the screen says so.
- No change has been observed on a real competitor yet: that needs a second reading after the website changes.
- The AI strategist was tested with stored answers only; no live call was made.
- Not for hosted use until the crawler information page is published and the release is approved (ADR 0012).
