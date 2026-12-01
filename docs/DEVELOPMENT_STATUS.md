# Development status

Last updated: 2026-12-01. Update after every milestone and before ending a major session. Never put credentials,
keys, tokens or personal data here. Verify everything below against `git log` and the working tree.

## Current milestone

**M4.4 complete pending human review; M4.5a not started.** Commits: `0e887f0` (extraction), `e712dbe`
(stabilization), and "M4.4: Harden extraction provenance and edge-case handling" (follow-up review). The M4.5 plan
is approved in principle (split 4.5a/b/c, nullable `inlinks_internal`, SimHash ≤ 3 with ≥ 50 words, bounded direct
link verification, validation-site crawl moved to M4.9, zero Firecrawl credits). **Implementation of M4.5a waits
for explicit approval.**

Review history: `e712dbe` was reviewed by an AI assistant (ChatGPT) at the owner's request. That is an AI-assisted
review, not independent human sign-off; no human sign-off is recorded yet.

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
| M4.4 | HTML extraction, link graph, structured data, questions, entities, fingerprints | `0e887f0`, `e712dbe`, hardening commit |

Nothing is pushed by agents; pushing needs explicit approval. `git log -4` shows the latest hashes.

## Uncommitted changes

None after the hardening commit (verify with `git status`).

## Architecture decisions (details: `docs/architecture/m4-full-site-crawl.md` §14, §15.4; `docs/adr/`)

- Firecrawl `rawHtml` (rendered) plus our own pinned fetcher (source HTML, headers, redirects, robots, sitemaps).
- parse5 for HTML (with a budgeted tree adapter); robots-parser 3.1.2; fast-xml-parser 5.12.1 (entities off).
- No raw HTML, full markdown or FAQ answer text is stored; only bounded derived fields, hashes and counts.
- Rendered and source head signals are stored separately (`head_source`, `head_source_differs`).
- Every signal family records `collected`, `truncated`, `unavailable` or `not_checked` (`signal_status`).
- Main content: first eligible visible `<main>` with words, else `<body>`, minus scripts, frames, hidden elements,
  navigation and page chrome. Static visibility policy: `hidden` (not `until-found`); CSS is not evaluated.
- Fingerprints only from complete observations (no character cap hit, no depth cut); extractor version `html-v2`.
- Parser budget 200,000 created nodes; over it, a document is refused as `too_complex` and its signals unavailable.
- Entities are declarations, never verified facts. AEO/GEO observations are not measured AI visibility.
- M4.5–M4.8 use zero Firecrawl credits; the purpose-built validation-site crawl happens in M4.9.
- Default 10 pages per site run; hard ceiling 300; site runs cannot be started from the API or UI yet.

## Follow-up review of `e712dbe` (findings, reproduction, fix, tests)

Every finding was reproduced on `e712dbe` before any change (scratch script against the existing APIs), and each
has regression tests in `tests/crawl-html-hardening.test.ts` (21 tests) written before the fix.

| # | Finding | Reproduced on `e712dbe` | Fix | Tests |
|---|---|---|---|---|
| 1 | Hidden content and region consistency | **Confirmed.** Hidden text counted (7 words for 4) and in statistics; `<main>` under a hidden ancestor used; multiple mains (hidden, empty, visible) fell back to a body that included the hidden main | Static visibility policy (`isHidden`) in the content filter (text, hash, SimHash and statistics share it); eligible-main rule (not hidden, no hidden or chrome ancestor); first eligible main with words | 5: hidden descendants, `until-found`, hidden ancestor / main inside aside, multiple and role mains, `aria-hidden` kept |
| 2 | Accordion answer association | **Confirmed.** Deduplicated `<h3><button aria-controls>` lost its answer (null instead of 5); the next question absorbed its neighbour's answer (7 instead of 2) | The heading keeps its button as control; an existing `aria-controls` target is the answer (explicit beats position); sibling heuristic only without one | 2: target beyond the next heading, nested container, missing target fallback, counted once |
| 3 | Content truncation provenance | **Confirmed.** Two different pages sharing a 1 MB prefix got the **same** content hash with no truncation recorded; depth-cut pages had hashes; capped answer lengths had no provenance | `collectText` reports truncation; `truncation.content`, signal `truncated`, null `content_hash`/`simhash` for capped text and for depth-cut documents; `content_stats.answer_words_capped` lists lower-bound positions | 4 |
| 4 | Charset prescan | **Confirmed.** Meta in comments, `charset=` in unrelated attributes, invalid-then-valid labels, pragma without `http-equiv`, `x-user-defined` all mishandled (header precedence and attribute order were already correct) | New `crawl/charset.ts`: WHATWG prescan of 1,024 bytes (comments and other tags skipped, `need pragma` rules, unknown labels skipped, UTF-16 → UTF-8, `x-user-defined` → windows-1252); BOM > HTTP > meta > UTF-8 | 6: comments, attributes, invalid then valid, pragma order, BOMs (UTF-8, UTF-16LE/BE) and HTTP precedence, UTF-16/x-user-defined/1,024-byte bound |
| 5 | Parser resource limits | **Confirmed, most severe.** The post-parse depth limit did not bound parsing: 7 KB of crafted HTML used 364 MB, 29 KB used 1.8 GB / 10 s, 57 KB crashed the process (heap exhausted). Linear 2 MB inputs took up to 3.9 s and 809 MB | Node budget in the parse5 tree adapter (`html/tree-adapter.ts`): 200,000 created nodes, then the parse is abandoned and the page reported `too_complex`. Source locations dropped (merged `<html>`/`<body>` attributes tracked by the adapter instead), lowering memory | 4: 30 KB amplification refused, refusal reported as unavailable, 120k-node page still parsed, stray-attribute rule kept |

Benchmark after the fix (Node 26, laptop, fresh process per case; RSS includes ~55 MB Node baseline):

| Crafted input | Before | After |
|---|---|---|
| Formatting reconstruction 500² (7 KB) / 2k² (29 KB) / 4k² (57 KB) | 364 MB / 1.8 GB, 10 s / crash | refused: 140 / 141 / 144 MB, ≤ 0.3 s |
| 2 MB nested `<div>` / unclosed `<b>` / adoption-agency / nested tables | 0.68–0.81 GB, 1.5–3.9 s parse | refused: 131–226 MB, 0.25–0.8 s |
| 2 MB ordinary text / 1.4 MB attributes / 2 MB comment | ≤ 233 MB | parsed: 182 / 101 / 58 MB, ≤ 0.5 s |
| Ordinary 200,000-node page (budget size) | — | parsed: 182 MB, 0.6 s (420,000 nodes would reach 256 MB) |

Supabase Edge Function limits (docs, read 2026-12-01): 256 MB memory, 2 s CPU per worker, 150 s (free) / 400 s
(paid) wall clock.

Two earlier tests (`0e887f0`) asserted partial observation of 260,000/420,000-node pages at a 200,000 visit cap.
That cap became unreachable under the parse budget and was removed; the tests now assert the refusal.

## Existing issues addressed

- **E2E preflight** now checks membership and data on the isolated **local** stack (`scripts/e2e-local-stack.mjs`,
  no `--linked`/`--remote`) and fails with a "start the local stack" hint when it is down. Verified: all checks
  pass (viewer, 6 succeeded runs). `npm run test:e2e:user -- --grant-viewer`, which wrote to the hosted project,
  is now refused before any network call. Tests: `tests/e2e-local-stack.test.ts` (3).
- **Historical secret findings** (reviewed without printing values; names, types and fingerprints only):
  - `73d565a` (and `0f060f5`): nine `supabase/.temp/*` CLI state files. Version strings, a storage migration
    name, project ref, `linked-project.json` (ref, name, organization id and slug) and `pooler-url` (no password
    component, no JWT, no key). **Identifiers, not credentials; no rotation needed.** Untracked since `07e9e5e`.
  - `944cd29` `.env.local`: Supabase URL, Supabase publishable key, Clerk publishable key: browser-public by
    design, **no rotation needed**.
  - `944cd29` `.env.e2e.local`: a **Clerk test-instance secret key** (genuine exposure; commit is on
    `origin/main` of a public repository), plus the E2E test e-mail and project id. Owner reports it revoked; the
    key in use now has a different scanner fingerprint (`a5a7c106b2` vs exposed `8b859b72c4`), consistent with
    rotation. Revocation itself cannot be verified without using the old key, which is not done.
  - The historical scanner stays enabled and still reports these; history is not rewritten.

## Test results (2026-12-01, hardening commit)

| Check | Result |
|---|---|
| Unit (`npm test`) | 378 / 378 pass (354 + 21 hardening + 3 local-stack tooling) |
| Typecheck (`npm run lint`), build | pass |
| Database: `supabase db reset --local` (15 migrations from empty), `supabase test db` | 258 / 258 pass |
| Deno check, all five Edge Functions | pass (Inngest re-checked after the `tree-adapter.ts` split) |
| Secret scan, tracked files | pass |
| Secret scan, history | **fails on old commits** (above): pre-existing, documented, not suppressed |
| E2E (`npm run test:e2e`, local stack, 3 workers) | 92 / 92 pass |
| E2E preflight (local stack) | all checks pass |
| Local integration, 3 pages, recorded Firecrawl responses | pass: 3 pages, `/contact` skipped (budget), 13 links, fingerprints byte-identical to earlier runs, source HTML decoded (`parsed`), `answer_words_capped = []`, 3 usage rows, reservation released, provider gaps 3.6 s and 3.3 s (delay 1 s), 13 steps, largest output 211 bytes |

The `tree-adapter.ts` split (a move with no behaviour change) came after the E2E and integration runs; it was
re-verified with the unit suite, typecheck, build and the Inngest Deno check.

## Known limitations

- Visibility is static markup only: CSS (`display:none`, off-screen), scripts and computed styles are not
  evaluated; `aria-hidden` content is counted.
- Images: `srcset`, `<picture>` sources and lazy-loading attributes (`data-src`, `data-srcset`) are not read; an
  invalid `src` is recorded as `missing`.
- FAQ answers: `answer_words` reads at most 20,000 characters (`answer_words_capped` marks lower bounds); answers
  not in the DOM (collapsed, loaded on click) are recorded as not present, never guessed.
- Content: text beyond 1,000,000 characters is not read (truncated, no fingerprints); content below 256 nesting
  levels is cut (truncated, no fingerprints); documents over 200,000 parsed nodes are refused (`too_complex`).
- Encoding: no re-decoding after a `<meta>` beyond 1,024 bytes; no guessing for undeclared legacy encodings.
- Resources: worst refused inputs still peak near 170 MB above Node's baseline, and linear 2 MB inputs take up to
  0.8 s in Node; both should be re-measured in the Deno Edge runtime (2 s CPU, 256 MB) before launch (M4.9).
- `analysis_pages.inlinks_internal` is 0 for every page until M4.5a makes it nullable and computes it.
- Links are followed from the first 500 distinct targets per page.
- The timing-ratio complexity tests compare two sizes on one machine; heavy background load could disturb them.

## Security requirements and open items

- Clerk secret key exposed in `944cd29`: owner reports revoked; current key differs (fingerprints above).
- Hosted Supabase project is development-only. Authenticated E2E uses only the isolated local stack; the tooling
  no longer reads or writes the hosted project for E2E.
- GitHub repository is public and push protection is disabled. **Unresolved.**
- History secret scan keeps reporting the findings above; the scanner stays enabled; history is not rewritten.
- Production Clerk, production auth isolation and deployment: deferred to launch preparation (ADR 0004).
- Agents must not push, apply hosted migrations, deploy functions, configure production, spend Firecrawl
  credits, add paid services, or enable site-run creation in the public API/UI without explicit approval.

## API credit consumption

- Firecrawl: 3 requests / 3 credits total (M4.0 spike, 2026-11-30). Zero since. Integration runs use a local fake
  provider replaying the recorded responses, kept outside the repository in the local agent scratchpad of session
  `08792713…` (`spike/fc-1..3.json`, `integration/`). They can be lost on temp cleanup; copying them to a
  git-ignored folder is advisable.

## Pending approvals

1. Review of the hardening commit (`git show HEAD`).
2. Start of M4.5a (page audit rules and internal link aggregation).

## Exact next actionable step

Review the hardening commit; then approve M4.5a. M4.5a starts with failing tests for the page rules and the
nullable, distinct-page, self-link-free `inlinks_internal`.
