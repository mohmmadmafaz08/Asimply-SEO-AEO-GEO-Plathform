# Development status

Last updated: 2026-12-01. Update after every milestone and before ending a major session. Never put credentials,
keys, tokens or personal data here. Verify everything below against `git log` and the working tree.

## Current milestone

**M4.4 complete pending human review.** Extraction committed as `0e887f0`; acceptance review found six defects,
fixed in the stabilization commit "M4.4: Fix extraction accuracy, performance and regression defects". All checks
below pass. **M4.5 has not started**; its plan awaits approval.

## Completed milestones

| Milestone | Content | Commit(s) |
|---|---|---|
| M1 | Workspace, onboarding, project navigation, website verification | before `58c15ff` |
| M2 | Background homepage analysis, Firecrawl, Inngest, usage tracking and recovery | before `58c15ff` |
| M3 | Website Audit dashboard, findings, pages, history, project access controls | `58c15ff` (review fixes) |
| — | Signed-in E2E on the isolated local stack | `f93ecba`, `eb3e0cf`, `8a116f8` |
| M4.0 | Firecrawl capability spike (3 requests, 3 credits) | `9cc1bde` |
| M4.1 | Site-crawl database foundation (RLS, frontier, budget reservations) | `f957b39` |
| M4.2 | URL normalization, scope, robots.txt, sitemaps, SSRF | `101e693` |
| M4.3 | Site crawl coordinator (leases, retries, delays, cancellation, usage, finalization) | `51c4920`, `38c8783` |
| M4.4 | HTML extraction, link graph, structured data, questions, entities, fingerprints | `0e887f0` + stabilization commit |

Nothing is pushed by agents; pushing needs explicit approval. `git log -3` shows the latest hashes.

## Uncommitted changes

None after the stabilization commit (verify with `git status`).

## Architecture decisions (details: `docs/architecture/m4-full-site-crawl.md` §15.4, `docs/adr/`)

- Firecrawl `rawHtml` (rendered) plus our own pinned fetcher (source HTML, headers, redirects, robots, sitemaps).
- parse5 for HTML; robots-parser 3.1.2; fast-xml-parser 5.12.1 (entities off). Exact versions pinned.
- No raw HTML, full markdown or FAQ answer text is stored; only bounded derived fields, hashes and counts.
- Rendered and source head signals are stored separately (`head_source`, `head_source_differs`).
- Every signal family records `collected`, `truncated`, `unavailable` or `not_checked` (`signal_status`).
- Head signals come only from the document's own `<head>`; Firecrawl-inlined iframe documents are excluded.
- Main content: first visible `<main>` with words, else `<body>`, minus scripts, frames, navigation and page
  chrome. Extractor version `html-v2`; fingerprints of different versions are not comparable.
- Extraction work is linear: depth limit 256, node limit 200,000, answers measured for stored questions only.
- Entities are declarations, never verified facts. AEO/GEO observations are not measured AI visibility.
- Default 10 pages per site run; hard ceiling 300; also bound by budget, Inngest steps and time. Site runs
  cannot be started from the API or UI yet.

## Test results (2026-12-01, after stabilization)

| Check | Result |
|---|---|
| Unit (`npm test`) | 354 / 354 pass (324 before; +15 regression, +15 complexity) |
| Typecheck (`npm run lint`) | pass |
| Build (`npm run build`) | pass |
| Database: `supabase db reset --local` (all 15 migrations from empty), then `supabase test db` | 258 / 258 pass |
| Deno check, all five Edge Functions | pass |
| Secret scan, tracked files (`npm run check:secrets`) | pass |
| Secret scan, history (`npm run check:secrets:history`) | **fails on old commits**: `.env.local` in `944cd29`, Supabase CLI state in `73d565a`. Pre-existing; not suppressed; see Security |
| E2E (`npm run test:e2e`, isolated local stack, 3 workers) | 92 / 92 pass (also 92 / 92 before the fixes) |
| Local integration, 3 pages, recorded Firecrawl responses | pass (below) |

Integration evidence (Inngest Dev Server 1.53.0 + `supabase functions serve` + fake Firecrawl replaying the three
recorded spike responses; page limit 3 via `organization_usage_limits` on the local org, so `/contact`, which has
no recording, is skipped as `budget` instead of being fabricated):
- `/`, `/work`, `/services` fetched; `/contact` discovered from `/` and skipped; run `succeeded`, `partial = true`.
- 13 link rows (anchors, landmarks, `rel`, `target_blank`, no false fragments); Instagram link external.
- Titles, lang, Open Graph/Twitter, h1, heading outlines, 1 image, 5 FAQ questions (first answer present, four
  not in the HTML), 1 inlined frame excluded, `head_source_differs = []`, every family `collected`, `html-v2`.
- Word counts 380 / 35 / 65; content hashes and SimHash identical before and after the fixes (this site uses
  `<main>`) and identical to the Node extraction of the same pages.
- 3 usage rows (`succeeded`, 1 credit `reported`); reservation 3/3 `released`; summary 3 fetched, 1 skipped.
- Provider requests 2.8 s and 3.1 s apart (crawl delay 1 s); largest durable step output 211 bytes; a duplicate
  event from the reconciler started no second run.

## M4.4 defects found in review and fixed (stabilization commit)

| # | Defect | Fix | Regression tests |
|---|---|---|---|
| 1 | Without `<main>`, scripts, styles, inlined frames and nested chrome counted as content (24 words for 4) | Deterministic content region and exclusions (`content.ts`, `textOf` filter); statistics over the same region | 6 in `crawl-html-regressions.test.ts`, incl. same hash and SimHash with and without semantic HTML |
| 2 | Superlinear question extraction (0.76 MB: 17–31 s) | One detection pass; answers for stored questions only; id map; memoized ancestors; depth limit 256 | 15 in `crawl-html-complexity.test.ts` (node-visit ratio, relative time ratio, per-node bound, depth cut) |
| 3 | `<h3><button>Q?</button></h3>` counted twice | Button wrapped by a heading with the same question is skipped | 2 |
| 4 | `Link` header canonical not validated (over 2,048 chars broke the page save) | Normalizer validation; invalid counted; `canonical_kind = invalid` | 2 |
| 5 | `#top` before a real self link made the target a fragment | Fragment only if every reference is a fragment; first real link is representative | 2 |
| 6 | Source HTML always decoded as UTF-8 | BOM, then Content-Type charset, then `<meta>` prescan, then UTF-8 | 3 |

Benchmark (fresh process per case, median of three; before = `0e887f0`):

| Document | Before | After | Peak RSS before → after |
|---|---|---|---|
| 20,000 question headings (0.76 MB) | 31,073 ms (17 s in an earlier run) | 458 ms | 226 → 181 MB |
| 20,000 `aria-controls` buttons (0.84 MB) | 22,765 ms | 320 ms | 153 → 156 MB |
| Recorded homepage fixture | 127 ms | 49 ms | 75 → 64 MB |

Node visits for 10x input: 9.67x (headings), 9.86x (buttons), 9.86x (accordion).

## Known limitations

- `analysis_pages.inlinks_internal` is 0 for every page: no writer yet (M4.5). Self-links are stored in the link
  graph and must be excluded when counting inlinks.
- `<img srcset>`, `<picture>` and lazy `data-src` are not read; an invalid `src` is recorded as `missing`.
- Internal links are followed only from the first 500 distinct targets per page (`links` then `truncated`).
- `answer_words` counts words in at most 20,000 characters after a question.
- Content inside elements nested more than 256 levels deep is not observed (reported as `truncated`).
- Collapsed accordion answers not in the DOM are recorded as not present, never guessed.
- `canonical_points_elsewhere` marks a page `non_indexable` (a technical signal, not index status).
- The timing-ratio complexity tests compare two sizes on the same machine; heavy background load could still
  disturb them (best of three reduces this).
- `scripts/e2e-preflight.mjs` checks membership on the **hosted** linked project (`--linked --read-only`), not the
  local stack, so it reports "No membership" although local E2E works. Do not run its `--grant-viewer` hint.

## Security requirements and open items

- Clerk secret key exposed earlier: revoked. Hosted Supabase project is development-only.
- Authenticated E2E uses only the isolated local Supabase stack.
- GitHub repository is public and push protection is disabled. **Unresolved.**
- History secret scan flags `.env.local` (`944cd29`) and Supabase CLI state (`73d565a`). Any secret ever committed
  there must be treated as exposed and rotated. **Unresolved.** The scanner stays enabled; history is not rewritten.
- Production Clerk, production auth isolation and deployment: deferred to launch preparation (ADR 0004).
- Agents must not push, apply hosted migrations, deploy functions, configure production, spend Firecrawl
  credits, add paid services, or enable site-run creation in the public API/UI without explicit approval.

## API credit consumption

- Firecrawl: 3 requests / 3 credits total (M4.0 spike, 2026-11-30). Zero since. Integration runs use a local fake
  provider replaying the recorded responses, kept outside the repository in the local agent scratchpad of session
  `08792713…` (`spike/fc-1..3.json`, `integration/`). They can be lost on temp cleanup; copying them to a
  git-ignored folder is advisable.

## Pending approvals

1. Human review of the M4.4 stabilization diff (`git show HEAD`).
2. M4.5 implementation plan.

## Exact next actionable step

Review the stabilization commit. Then approve, amend or reject the M4.5 plan; implementation starts only after
approval.
