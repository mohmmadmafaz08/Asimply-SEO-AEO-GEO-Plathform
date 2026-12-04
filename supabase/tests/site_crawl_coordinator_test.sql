BEGIN;

SELECT * FROM no_plan();

-- Fixtures: organization A (owner, viewer) and B, verified projects with business context.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"clerk_coord_a","role":"authenticated"}', true);
SELECT set_config('test.org_a', public.create_organization('Coordinator Org A', 'SMB')::text, true);
WITH p AS (
  INSERT INTO public.projects (organization_id, name, domain, normalized_url, verification_method)
  VALUES (current_setting('test.org_a')::uuid, 'Site A', 'a.example', 'https://a.example/%7eteam', 'html_meta') RETURNING id
) SELECT set_config('test.project_a', (SELECT id::text FROM p), true);
SELECT set_config('request.jwt.claims', '{"sub":"clerk_coord_b","role":"authenticated"}', true);
SELECT set_config('test.org_b', public.create_organization('Coordinator Org B', 'SMB')::text, true);
WITH p AS (
  INSERT INTO public.projects (organization_id, name, domain, normalized_url, verification_method)
  VALUES (current_setting('test.org_b')::uuid, 'Site B', 'b.example', 'https://b.example', 'html_meta') RETURNING id
) SELECT set_config('test.project_b', (SELECT id::text FROM p), true);

SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
UPDATE public.projects SET verification_status = 'verified', verified_at = now()
WHERE organization_id IN (current_setting('test.org_a')::uuid, current_setting('test.org_b')::uuid);
INSERT INTO public.business_contexts (project_id, industry, target_locations, products_services, target_audience, competitor_urls)
SELECT id, 'Software', ARRAY['India'], ARRAY['Apps'], 'Founders', ARRAY[]::text[] FROM public.projects
WHERE organization_id IN (current_setting('test.org_a')::uuid, current_setting('test.org_b')::uuid);
INSERT INTO public.organization_members (organization_id, user_id, role)
VALUES (current_setting('test.org_a')::uuid, 'clerk_coord_viewer', 'viewer');

-- Seed canonicalization: identical to the TypeScript seedUrl() (tests/crawl-url-normalize.test.ts).
SELECT is(app_private.crawl_seed_url(input), expected, 'seed for ' || input) FROM (VALUES
  ('https://mafazstudios.netlify.app', 'https://mafazstudios.netlify.app/'),
  ('https://example.com/%7euser', 'https://example.com/~user'),
  ('https://example.com/caf%c3%a9', 'https://example.com/caf%C3%A9'),
  ('https://example.com/a%2fb', 'https://example.com/a%2Fb'),
  ('https://example.com/%41%42c', 'https://example.com/ABc'),
  ('https://example.com/100%', 'https://example.com/100%'),
  ('https://example.com./', 'https://example.com./'),
  ('https://xn--bcher-kva.example/de', 'https://xn--bcher-kva.example/de')
) AS corpus(input, expected);

SELECT set_config('test.run_a',
  public.create_analysis_run(current_setting('test.project_a')::uuid, 'clerk_coord_a', 'site') ->> 'run_id', true);
SELECT is((SELECT normalized_url FROM public.analysis_crawl_urls WHERE run_id = current_setting('test.run_a')::uuid),
  'https://a.example/~team', 'the frontier seed is canonicalized like the crawler normalizer');
SELECT is((SELECT url_hash FROM public.analysis_crawl_urls WHERE run_id = current_setting('test.run_a')::uuid),
  sha256(convert_to('https://a.example/~team', 'UTF8')), 'the seed hash covers the canonical URL');

-- 300-page ceiling --------------------------------------------------------------------------
INSERT INTO public.organization_usage_limits (organization_id, max_pages_per_site_run, max_firecrawl_requests_per_30_days)
VALUES (current_setting('test.org_b')::uuid, 500, 1000);
SELECT is((public.create_analysis_run(current_setting('test.project_b')::uuid, 'clerk_coord_b', 'site') ->> 'page_limit')::integer,
  300, 'a site run never exceeds the 300-page ceiling');
SELECT set_config('test.run_b', (SELECT id::text FROM public.analysis_runs WHERE project_id = current_setting('test.project_b')::uuid), true);

-- Discovery outcome and stored robots policy ------------------------------------------------------
SELECT lives_ok($$ SELECT public.transition_analysis_run(current_setting('test.run_a')::uuid, 'running', 'discovering') $$, 'A discovering');
SELECT lives_ok($$ SELECT public.save_crawl_robots(current_setting('test.run_a')::uuid, '{"origin":"https://a.example","status":"found",
  "http_status":200,"crawl_delay_ms":2000,"crawl_delay_exceeded":false,"body":"User-agent: *\nDisallow: /x",
  "sitemaps":["https://a.example/sitemap.xml"]}'::jsonb) $$, 'a robots policy is stored');
SELECT lives_ok($$ SELECT public.save_crawl_robots(current_setting('test.run_a')::uuid, '{"origin":"https://a.example","status":"error",
  "error_code":"ROBOTS_UNAVAILABLE","crawl_delay_ms":1000,"crawl_delay_exceeded":false,"body":null,"sitemaps":[]}'::jsonb) $$,
  'storing the same origin again is a no-op');
SELECT is((SELECT status || ':' || crawl_delay_ms FROM public.analysis_crawl_robots WHERE run_id = current_setting('test.run_a')::uuid),
  'found:2000', 'the first stored policy for an origin is kept');
SELECT throws_ok($$ SELECT public.save_crawl_robots(current_setting('test.run_a')::uuid, '{"origin":"https://evil.example","status":"found",
  "crawl_delay_ms":500,"crawl_delay_exceeded":false,"body":"","sitemaps":[]}'::jsonb) $$, '23514', NULL,
  'a crawl delay below 1 s is rejected');
SELECT lives_ok($$ SELECT public.record_crawl_discovery(current_setting('test.run_a')::uuid, 'found', 12, 2000) $$, 'discovery recorded');
SELECT is((SELECT robots_status || ':' || sitemap_urls_found FROM public.analysis_runs WHERE id = current_setting('test.run_a')::uuid),
  'found:12', 'the run records the robots outcome and sitemap URL count');
SELECT is((SELECT crawl_delay_ms FROM public.analysis_crawl_configs WHERE run_id = current_setting('test.run_a')::uuid),
  2000, 'the crawl delay is stored on the run configuration');
SELECT lives_ok($$ SELECT public.transition_analysis_run(current_setting('test.run_a')::uuid, 'running', 'fetching') $$, 'A fetching');
SELECT throws_ok($$ SELECT public.record_crawl_discovery(current_setting('test.run_a')::uuid, 'found', 1, 1000) $$,
  'AT002', NULL, 'discovery can only be recorded while discovering');

-- Idempotent claims with a lease key --------------------------------------------------------------
SELECT is(public.enqueue_crawl_urls(current_setting('test.run_a')::uuid, (SELECT jsonb_agg(jsonb_build_object(
  'url', 'https://a.example/p' || i, 'normalized_url', 'https://a.example/p' || i,
  'url_hash', encode(sha256(convert_to('https://a.example/p' || i, 'UTF8')), 'hex'), 'source', 'link', 'depth', 1))
  FROM generate_series(1, 3) AS i)), 3, 'three URLs enqueued');
SELECT set_config('test.claim1', (SELECT id::text FROM public.claim_crawl_urls(current_setting('test.run_a')::uuid, 1, 'step-page-0')), true);
SELECT is((SELECT id::text FROM public.claim_crawl_urls(current_setting('test.run_a')::uuid, 1, 'step-page-0')),
  current_setting('test.claim1'), 'claiming again with the same lease key returns the same URL');
SELECT is((SELECT requests_issued FROM public.crawl_budget_reservations WHERE run_id = current_setting('test.run_a')::uuid),
  1, 'a repeated claim does not draw budget twice');
SELECT isnt((SELECT id::text FROM public.claim_crawl_urls(current_setting('test.run_a')::uuid, 1, 'step-page-1')),
  current_setting('test.claim1'), 'a new lease key claims the next URL');

-- Provider usage: pending before the request, settled after, superseded or unknown after a crash ----------
SELECT lives_ok(format($$ SELECT public.begin_provider_request(%L::uuid, 'fc:%s:t0', 'fc:%s:') $$,
  current_setting('test.run_a'), current_setting('test.claim1'), current_setting('test.claim1')), 'request intent recorded');
SELECT is((SELECT outcome || ':' || credits_basis FROM public.provider_usage WHERE idempotency_key = 'fc:' || current_setting('test.claim1') || ':t0'),
  'pending:unknown', 'an intent is pending with unknown credits');
SELECT lives_ok(format($$ SELECT public.begin_provider_request(%L::uuid, 'fc:%s:t1', 'fc:%s:') $$,
  current_setting('test.run_a'), current_setting('test.claim1'), current_setting('test.claim1')), 'a retry records a new intent');
SELECT is((SELECT outcome FROM public.provider_usage WHERE idempotency_key = 'fc:' || current_setting('test.claim1') || ':t0'),
  'unknown', 'the intent of a crashed attempt becomes unknown, never silently dropped');
SELECT lives_ok(format($$ SELECT public.settle_provider_request('fc:%s:t1', 'failed', 0, 'estimated') $$, current_setting('test.claim1')),
  'a failed request is settled with its credit basis');
SELECT lives_ok(format($$ SELECT public.settle_provider_request('fc:%s:t1', 'succeeded', 5, 'reported') $$, current_setting('test.claim1')),
  'settling a final row again is a no-op');
SELECT is((SELECT outcome || ':' || credits_used || ':' || credits_basis FROM public.provider_usage
           WHERE idempotency_key = 'fc:' || current_setting('test.claim1') || ':t1'), 'failed:0:estimated', 'final usage rows never change');
SELECT throws_ok($$ SELECT public.settle_provider_request('x', 'succeeded', 1, 'guessed') $$, '22023', NULL,
  'an unknown credit basis is rejected');
SELECT is((SELECT sum(request_count)::integer FROM public.provider_usage WHERE run_id = current_setting('test.run_a')::uuid),
  2, 'every provider request counts against the budget, including unknown outcomes');

-- The page save settles a pending intent with reported credits ---------------------------------
SELECT set_config('test.claim2', (SELECT id::text FROM public.analysis_crawl_urls
  WHERE run_id = current_setting('test.run_a')::uuid AND lease_key = 'step-page-1'), true);
SELECT lives_ok(format($$ SELECT public.begin_provider_request(%L::uuid, 'fc:%s:t0', 'fc:%s:') $$,
  current_setting('test.run_a'), current_setting('test.claim2'), current_setting('test.claim2')), 'intent for the second URL');
SELECT lives_ok(format($$ SELECT public.save_crawled_page(%L::uuid, %L::uuid, '{"http_status":200,"fetch_status":"fetched"}'::jsonb, 1, 'fc:%s:t0') $$,
  current_setting('test.run_a'), current_setting('test.claim2'), current_setting('test.claim2')), 'page saved');
SELECT is((SELECT outcome || ':' || credits_used || ':' || credits_basis FROM public.provider_usage
           WHERE idempotency_key = 'fc:' || current_setting('test.claim2') || ':t0'), 'succeeded:1:reported',
  'the save settles the intent with the reported credits');

-- Stopping the frontier for a reason ---------------------------------------------------------------
SELECT is(public.skip_pending_crawl_urls(current_setting('test.run_a')::uuid, 'time_limit'), 2, 'pending URLs are skipped with the reason');
SELECT throws_ok($$ SELECT public.skip_pending_crawl_urls(current_setting('test.run_a')::uuid, 'whatever') $$, '22023', NULL,
  'an unknown stop reason is rejected');

-- Summary -------------------------------------------------------------------------------------------
SELECT lives_ok($$ SELECT public.transition_analysis_run(current_setting('test.run_a')::uuid, 'running', 'verifying_links') $$, 'A verifying');
SELECT lives_ok($$ SELECT public.transition_analysis_run(current_setting('test.run_a')::uuid, 'running', 'aggregating') $$, 'A aggregating');
SELECT lives_ok($$ SELECT public.write_run_summary(current_setting('test.run_a')::uuid) $$, 'summary written');
SELECT lives_ok($$ SELECT public.write_run_summary(current_setting('test.run_a')::uuid) $$, 'writing the summary again is safe');
SELECT is((SELECT pages_fetched || '/' || pages_failed || '/' || pages_skipped FROM public.analysis_run_summaries
           WHERE run_id = current_setting('test.run_a')::uuid), '1/0/3', 'the summary counts frontier outcomes');
SELECT is(public.crawl_url_counts(current_setting('test.run_a')::uuid),
  '{"fetched":1,"failed":0,"skipped":3,"pending":0,"leased":0}'::jsonb, 'frontier counts by status');
SELECT is((SELECT status || ':' || skip_reason || ':' || last_error_code FROM public.analysis_crawl_urls
           WHERE id = current_setting('test.claim1')::uuid), 'skipped:not_completed:NOT_COMPLETED',
  'a lease left open when fetching ends is a skip without result, not a page failure');
SELECT is((SELECT partial FROM public.analysis_runs WHERE id = current_setting('test.run_a')::uuid), false,
  'partial is decided when the run succeeds');

-- Ending a run: leases, pending usage and the reservation are all released ---------------------------
SELECT lives_ok($$ SELECT public.transition_analysis_run(current_setting('test.run_b')::uuid, 'running', 'discovering') $$, 'B discovering');
SELECT lives_ok($$ SELECT public.transition_analysis_run(current_setting('test.run_b')::uuid, 'running', 'fetching') $$, 'B fetching');
SELECT set_config('test.claim_b', (SELECT id::text FROM public.claim_crawl_urls(current_setting('test.run_b')::uuid, 1, 'b-0')), true);
SELECT lives_ok(format($$ SELECT public.begin_provider_request(%L::uuid, 'fc:%s:t0', 'fc:%s:') $$,
  current_setting('test.run_b'), current_setting('test.claim_b'), current_setting('test.claim_b')), 'B request in flight');
SELECT throws_ok($$ SELECT public.cancel_analysis_run(current_setting('test.run_b')::uuid, 'clerk_coord_a') $$, '42501', NULL,
  'another organization cannot cancel a run');
SELECT throws_ok($$ SELECT public.cancel_analysis_run(current_setting('test.run_a')::uuid, 'clerk_coord_viewer') $$, '42501', NULL,
  'a viewer cannot cancel a run');
SELECT is((public.cancel_analysis_run(current_setting('test.run_b')::uuid, 'clerk_coord_b') ->> 'cancelled')::boolean, true,
  'an editor or owner can cancel an active run');
SELECT is((SELECT status || ':' || error_code FROM public.analysis_runs WHERE id = current_setting('test.run_b')::uuid),
  'failed:RUN_CANCELLED', 'a cancelled run ends as failed with RUN_CANCELLED');
SELECT is((public.cancel_analysis_run(current_setting('test.run_b')::uuid, 'clerk_coord_b') ->> 'cancelled')::boolean, false,
  'cancelling a finished run changes nothing');
SELECT is((SELECT status || ':' || last_error_code FROM public.analysis_crawl_urls WHERE id = current_setting('test.claim_b')::uuid),
  'failed:RUN_ENDED', 'a URL leased when the run ended is closed');
SELECT is((SELECT outcome FROM public.provider_usage WHERE idempotency_key = 'fc:' || current_setting('test.claim_b') || ':t0'),
  'unknown', 'a request in flight when the run ended is recorded as unknown');
SELECT lives_ok(format($$ SELECT public.settle_provider_request('fc:%s:t0', 'succeeded', 1, 'reported') $$, current_setting('test.claim_b')),
  'the late provider answer can still be recorded');
SELECT is((SELECT outcome || ':' || credits_basis FROM public.provider_usage WHERE idempotency_key = 'fc:' || current_setting('test.claim_b') || ':t0'),
  'succeeded:reported', 'an unknown outcome is replaced by the real one when it arrives');
SELECT is((SELECT status FROM public.crawl_budget_reservations WHERE run_id = current_setting('test.run_b')::uuid),
  'released', 'the reservation is released');
SELECT throws_ok(format($$ SELECT public.begin_provider_request(%L::uuid, 'fc:late', 'fc:') $$, current_setting('test.run_b')),
  'AT002', NULL, 'no new provider request can start for a finished run');

-- A run older than the time limit is ended by the reconciler -------------------------------------------
UPDATE public.analysis_runs SET started_at = now() - interval '3 hours', heartbeat_at = now()
WHERE id = current_setting('test.run_a')::uuid;
SELECT ok(public.fail_stale_analysis_runs() >= 1, 'the reconciler ends runs past the time limit even with a fresh heartbeat');
SELECT is((SELECT error_code FROM public.analysis_runs WHERE id = current_setting('test.run_a')::uuid),
  'RUN_TIME_LIMIT', 'the reason is the run time limit');

-- Tenancy and browser access --------------------------------------------------------------------------
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"clerk_coord_b","role":"authenticated"}', true);
SELECT throws_ok($$ SELECT count(*) FROM public.analysis_crawl_robots $$, '42501', NULL, 'organization B cannot read robots policies at all');
SELECT set_config('request.jwt.claims', '{"sub":"clerk_coord_a","role":"authenticated"}', true);
SELECT throws_ok($$ SELECT count(*) FROM public.analysis_crawl_robots $$, '42501', NULL,
  'nor can a member read their own (M4.6.1: robots files stay server-side)');
SELECT throws_ok($$ SELECT public.cancel_analysis_run(current_setting('test.run_a')::uuid, 'clerk_coord_a') $$, '42501', NULL,
  'browser roles cannot call cancel directly');
SELECT throws_ok($$ SELECT public.begin_provider_request(current_setting('test.run_a')::uuid, 'k', 'k') $$, '42501', NULL,
  'browser roles cannot record provider requests');

SELECT * FROM finish();
ROLLBACK;
