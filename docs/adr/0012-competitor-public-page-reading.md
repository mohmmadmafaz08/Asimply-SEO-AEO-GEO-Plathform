# ADR 0012: Competitor Intelligence from a narrow public-page reading exception

Date: 2026-12-15. Status: accepted for local development.

## Context

Users, including new businesses without search traffic, want to know how competitors present themselves and what to do
about it. Asimply's crawler rule was "crawl only domains the organization has verified", and a competitor can never be
verified. Common competitor tools also show traffic, rankings and authority figures that Asimply does not measure.

## Decision

1. One exception to the crawl rule, approved in the M9 brief: the public pages of at most five websites per project that
   a person confirmed as competitors. A reading is the homepage and up to ten pages from the website's own sitemap.
2. The exception has its own code path (`_shared/competitors/`) and tables. It uses the same SSRF-safe pinned client and
   robots.txt rules, and a fixed budget of requests, time and bytes. It cannot set verification, ownership or write
   permission, and no competitor website is ever written to.
3. Business-context addresses are suggestions until a person adds them. Asimply never proposes a competitor itself, and
   neither does the AI.
4. Comparison, keyword suggestions, opportunities and changes come from fixed, versioned rules (`compete-v2`) with the
   quoted page as evidence. There are no scores. Traffic, rankings, search volume, difficulty, cost, backlinks,
   authority and revenue of a competitor are never shown or estimated.
5. "Not seen" never means "does not exist". On the project's own website a gap is called observed only when enough of
   the website was inspected; otherwise it is a possible gap and is ranked lower.
6. A change needs the same page in two readings. A page that was not read again is not reassessed, never removed.
7. Opportunities become ordinary `seo_tasks`. Competitor changes appear in M7 alerts and M8 investigations as context
   in the same period, never as a cause. There is no second task, alert or recovery system.
8. The AI strategist is optional, reads only the masked comparison, and runs under the M5 gates and limits.

## Consequences

- Off unless `COMPETITOR_ANALYSIS=local` on a local stack. Before hosting it: publish the crawler information page
  (`https://asimply.ai/bot`), review the limits, and get approval.
- Each website is read in short durable steps, one page each, because an Edge Function has about two seconds of CPU.
- Bump `COMPETITOR_CRAWLER_VERSION` on any selection, limit or extraction change: readings of different versions are not
  compared. Bump the comparison engine version on any rule change.
