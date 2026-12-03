BEGIN;

SELECT * FROM no_plan();

-- M4.5b: internal link verification. Eligible targets, claim/lease idempotency, request accounting,
-- the two-observation 30-second confirmation rule (enforced in the database), close reasons, run
-- end, summary counts, stage guards, tenant isolation and service-role-only writes.

CREATE FUNCTION pg_temp.hash(p_url text) RETURNS text LANGUAGE sql AS $$
  SELECT encode(sha256(convert_to(p_url, 'UTF8')), 'hex');
$$;
CREATE FUNCTION pg_temp.link(p_url text, p_internal boolean, p_fragment boolean) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('to_url', p_url, 'to_url_hash', pg_temp.hash(p_url), 'is_internal', p_internal,
    'is_fragment', p_fragment);
$$;
CREATE FUNCTION pg_temp.rec(p_seen text, p_status integer, p_state text, p_outcome text) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('state', p_state, 'outcome', p_outcome, 'error_code', NULL, 'observation', jsonb_build_object(
    'outcome', p_seen, 'method', 'get', 'status', p_status, 'head_status', p_status, 'final_url', 'https://l.example/x',
    'hops', 0, 'error', NULL, 'refused', NULL,
    'requests', jsonb_build_array(jsonb_build_object('method', 'head', 'status', p_status, 'error', NULL))));
$$;
CREATE FUNCTION pg_temp.check_id(p_run text, p_url text) RETURNS bigint LANGUAGE sql AS $$
  SELECT id FROM public.analysis_url_checks WHERE run_id = p_run::uuid AND url = p_url;
$$;
CREATE FUNCTION pg_temp.checks(p_run text) RETURNS text LANGUAGE sql AS $$
  SELECT string_agg(regexp_replace(url, '^https://[^/]+', '') || ':' || state || ':' || coalesce(outcome, '-') || ':'
    || coalesce(error_code, '-'), ',' ORDER BY id) FROM public.analysis_url_checks WHERE run_id = p_run::uuid;
$$;
-- A site run in verifying_links whose seed page links to p_links.
CREATE FUNCTION pg_temp.prepare_run(p_project uuid, p_links jsonb) RETURNS text LANGUAGE plpgsql AS $$
DECLARE
  new_run uuid;
  seed uuid;
BEGIN
  new_run := (public.create_analysis_run(p_project, 'clerk_link_a', 'site') ->> 'run_id')::uuid;
  PERFORM public.transition_analysis_run(new_run, 'running', 'discovering');
  PERFORM public.transition_analysis_run(new_run, 'running', 'fetching');
  SELECT id INTO seed FROM public.claim_crawl_urls(new_run, 1);
  PERFORM public.save_crawled_page(new_run, seed, jsonb_build_object('http_status', 200, 'links', p_links), 1,
    'links-' || new_run::text);
  PERFORM public.transition_analysis_run(new_run, 'running', 'verifying_links');
  RETURN new_run::text;
END;
$$;
GRANT EXECUTE ON FUNCTION pg_temp.hash(text), pg_temp.link(text, boolean, boolean), pg_temp.rec(text, integer, text, text),
  pg_temp.check_id(text, text), pg_temp.checks(text), pg_temp.prepare_run(uuid, jsonb) TO service_role, authenticated;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"clerk_link_a","role":"authenticated"}', true);
SELECT set_config('test.org_a', public.create_organization('Link Org A', 'SMB')::text, true);
WITH p AS (
  INSERT INTO public.projects (organization_id, name, domain, normalized_url, verification_method)
  VALUES (current_setting('test.org_a')::uuid, 'Links', 'l.example', 'https://l.example/', 'html_meta'),
         (current_setting('test.org_a')::uuid, 'Links two', 'm.example', 'https://m.example/', 'html_meta') RETURNING id, domain
) SELECT set_config('test.project_a', (SELECT id::text FROM p WHERE domain = 'l.example'), true),
         set_config('test.project_m', (SELECT id::text FROM p WHERE domain = 'm.example'), true);
SELECT set_config('request.jwt.claims', '{"sub":"clerk_link_b","role":"authenticated"}', true);
SELECT set_config('test.org_b', public.create_organization('Link Org B', 'SMB')::text, true);

SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
UPDATE public.projects SET verification_status = 'verified', verified_at = now()
WHERE organization_id = current_setting('test.org_a')::uuid;
INSERT INTO public.business_contexts (project_id, industry, target_locations, products_services, target_audience, competitor_urls)
SELECT id, 'Software', ARRAY['India'], ARRAY['Apps'], 'Founders', ARRAY[]::text[] FROM public.projects
WHERE organization_id = current_setting('test.org_a')::uuid;

-- Run 1: two fetched pages ---------------------------------------------------------------------------
SELECT set_config('test.run', public.create_analysis_run(current_setting('test.project_a')::uuid, 'clerk_link_a', 'site') ->> 'run_id', true);
SELECT lives_ok($$ SELECT public.transition_analysis_run(current_setting('test.run')::uuid, 'running', 'discovering') $$, 'discovering');
SELECT lives_ok($$ SELECT public.transition_analysis_run(current_setting('test.run')::uuid, 'running', 'fetching') $$, 'fetching');
SELECT is(public.enqueue_crawl_urls(current_setting('test.run')::uuid, jsonb_build_array(jsonb_build_object(
  'url', 'https://l.example/p2', 'normalized_url', 'https://l.example/p2', 'url_hash', pg_temp.hash('https://l.example/p2'),
  'source', 'link', 'depth', 1))), 1, 'second page enqueued');
SELECT set_config('test.seed_id', (SELECT id::text FROM public.claim_crawl_urls(current_setting('test.run')::uuid, 10) WHERE url = 'https://l.example/'), true);
SELECT set_config('test.p2_id', (SELECT id::text FROM public.analysis_crawl_urls WHERE run_id = current_setting('test.run')::uuid AND url = 'https://l.example/p2'), true);
SELECT lives_ok($$ SELECT public.save_crawled_page(current_setting('test.run')::uuid, current_setting('test.seed_id')::uuid,
  jsonb_build_object('http_status', 200, 'links', jsonb_build_array(
    pg_temp.link('https://l.example/a', true, false), pg_temp.link('https://l.example/b', true, false),
    pg_temp.link('https://l.example/p2', true, false), pg_temp.link('https://l.example/c', true, true),
    pg_temp.link('https://other.example/x', false, false))), 1, 'links-1') $$, 'home page saved with its link graph');
SELECT lives_ok($$ SELECT public.save_crawled_page(current_setting('test.run')::uuid, current_setting('test.p2_id')::uuid,
  jsonb_build_object('http_status', 200, 'links', jsonb_build_array(
    pg_temp.link('https://l.example/b', true, false), pg_temp.link('https://l.example/', true, false))), 1, 'links-2') $$,
  'second page saved');
SELECT throws_ok($$ SELECT public.plan_link_checks(current_setting('test.run')::uuid, 200) $$, 'AT002', NULL,
  'link checks are planned only while verifying links');
SELECT lives_ok($$ SELECT public.transition_analysis_run(current_setting('test.run')::uuid, 'running', 'verifying_links') $$, 'verifying links');

-- Planning -------------------------------------------------------------------------------------------
SELECT is(public.plan_link_checks(current_setting('test.run')::uuid, 200), 2,
  'eligible: internal, non-fragment targets the crawl did not fetch (external, fragment and fetched pages excluded)');
SELECT is((SELECT string_agg(replace(url, 'https://l.example', '') || ':' || linking_pages, ',' ORDER BY id)
           FROM public.analysis_url_checks WHERE run_id = current_setting('test.run')::uuid),
  '/b:2,/a:1', 'most-linked targets are planned first');
SELECT is(public.plan_link_checks(current_setting('test.run')::uuid, 200), 2, 'planning again inserts nothing');
SELECT throws_ok($$ SELECT public.plan_link_checks(current_setting('test.run')::uuid, -1) $$, '22023', NULL, 'a negative limit is rejected');

-- Claim and request accounting -----------------------------------------------------------------------
SELECT is((SELECT url FROM public.claim_link_check(current_setting('test.run')::uuid, 'k1', true)), 'https://l.example/b', 'claims the most-linked target');
SELECT is((SELECT url FROM public.claim_link_check(current_setting('test.run')::uuid, 'k1', true)), 'https://l.example/b',
  'a retried step with the same key resumes the held check');
SELECT ok(public.begin_link_request(current_setting('test.run')::uuid, pg_temp.check_id(current_setting('test.run'), 'https://l.example/b'), 'k1'),
  'a request on the held check is counted');
SELECT throws_ok(format($$ SELECT public.begin_link_request(%L::uuid, %s, 'other') $$, current_setting('test.run'),
  pg_temp.check_id(current_setting('test.run'), 'https://l.example/b')), 'P0002', NULL, 'requests need the lease key');

-- First 404/410 waits for confirmation ---------------------------------------------------------------
SELECT throws_ok(format($$ SELECT public.record_link_check(%L::uuid, %s, 'k1', %L::jsonb) $$, current_setting('test.run'),
  pg_temp.check_id(current_setting('test.run'), 'https://l.example/b'), pg_temp.rec('broken_candidate', 404, 'done', 'confirmed_broken')),
  '22023', NULL, 'a single 404 is never a confirmed broken link');
SELECT throws_ok(format($$ SELECT public.record_link_check(%L::uuid, %s, 'k1', %L::jsonb) $$, current_setting('test.run'),
  pg_temp.check_id(current_setting('test.run'), 'https://l.example/b'), pg_temp.rec('broken_candidate', 500, 'awaiting_confirmation', NULL)),
  '22023', NULL, 'only a 404 or 410 can await confirmation');
SELECT is(public.record_link_check(current_setting('test.run')::uuid, pg_temp.check_id(current_setting('test.run'), 'https://l.example/b'),
  'k1', pg_temp.rec('broken_candidate', 404, 'awaiting_confirmation', NULL)), 'awaiting_confirmation', 'a first 404 awaits confirmation');
SELECT is(public.record_link_check(current_setting('test.run')::uuid, pg_temp.check_id(current_setting('test.run'), 'https://l.example/b'),
  'k1', pg_temp.rec('broken_candidate', 404, 'awaiting_confirmation', NULL)), 'awaiting_confirmation', 'a repeated record changes nothing');
SELECT is((SELECT jsonb_array_length(observations) || ':' || requests || ':' || coalesce(outcome, 'open') FROM public.analysis_url_checks
           WHERE id = pg_temp.check_id(current_setting('test.run'), 'https://l.example/b')), '1:1:open', 'one observation, one request, no outcome yet');
SELECT is((SELECT count(*)::integer FROM public.claim_link_check(current_setting('test.run')::uuid, 'k2', false)), 0,
  'the confirmation is not due before 30 s');
SELECT is(public.link_check_status(current_setting('test.run')::uuid), '{"pending": 1, "awaiting": 1, "confirm_in_ms": 30000}'::jsonb,
  'status reports open work and the wait until the confirmation is due');

-- An early confirmation is refused even if a check is somehow held before its time.
UPDATE public.analysis_url_checks SET state = 'leased', lease_key = 'k-early'
WHERE id = pg_temp.check_id(current_setting('test.run'), 'https://l.example/b');
SELECT throws_ok(format($$ SELECT public.record_link_check(%L::uuid, %s, 'k-early', %L::jsonb) $$, current_setting('test.run'),
  pg_temp.check_id(current_setting('test.run'), 'https://l.example/b'), pg_temp.rec('broken_candidate', 404, 'done', 'confirmed_broken')),
  '22023', NULL, 'a second 404 less than 30 s later does not confirm');
-- Simulate the 30 s passing (now() is fixed inside a transaction).
UPDATE public.analysis_url_checks SET state = 'awaiting_confirmation', lease_key = NULL, confirm_after = now() - interval '1 second'
WHERE id = pg_temp.check_id(current_setting('test.run'), 'https://l.example/b');
SELECT is((SELECT url FROM public.claim_link_check(current_setting('test.run')::uuid, 'k2', false)), 'https://l.example/b',
  'a due confirmation is claimed even when no new target is allowed');
SELECT throws_ok(format($$ SELECT public.record_link_check(%L::uuid, %s, 'k2', %L::jsonb) $$, current_setting('test.run'),
  pg_temp.check_id(current_setting('test.run'), 'https://l.example/b'), pg_temp.rec('access_restricted', 403, 'done', 'confirmed_broken')),
  '22023', NULL, 'a 403 never confirms a broken link');
SELECT throws_ok(format($$ SELECT public.record_link_check(%L::uuid, %s, 'k2', %L::jsonb) $$, current_setting('test.run'),
  pg_temp.check_id(current_setting('test.run'), 'https://l.example/b'), pg_temp.rec('rate_limited', 429, 'done', 'reachable')),
  '22023', NULL, 'the outcome must be what the observation saw');
SELECT is(public.record_link_check(current_setting('test.run')::uuid, pg_temp.check_id(current_setting('test.run'), 'https://l.example/b'),
  'k2', pg_temp.rec('broken_candidate', 404, 'done', 'confirmed_broken')), 'done', 'a second 404 30 s later confirms');
SELECT is((SELECT outcome || ':' || jsonb_array_length(observations) || ':' || attempts || ':' || http_status || ':' || method
             || ':' || (observations -> 0 ? 'observed_at')::text
           FROM public.analysis_url_checks WHERE id = pg_temp.check_id(current_setting('test.run'), 'https://l.example/b')),
  'confirmed_broken:2:2:404:get:true', 'both observations are kept with their time');

-- Request budget -------------------------------------------------------------------------------------
UPDATE public.analysis_crawl_configs SET link_request_limit = 2 WHERE run_id = current_setting('test.run')::uuid;
SELECT is((SELECT url FROM public.claim_link_check(current_setting('test.run')::uuid, 'k3', true)), 'https://l.example/a', 'next target');
SELECT ok(public.begin_link_request(current_setting('test.run')::uuid, pg_temp.check_id(current_setting('test.run'), 'https://l.example/a'), 'k3'),
  'second request of the run is within the budget');
SELECT ok(NOT public.begin_link_request(current_setting('test.run')::uuid, pg_temp.check_id(current_setting('test.run'), 'https://l.example/a'), 'k3'),
  'the third request is refused before it is sent');
SELECT is(public.record_link_check(current_setting('test.run')::uuid, pg_temp.check_id(current_setting('test.run'), 'https://l.example/a'),
  'k3', pg_temp.rec('reachable', 200, 'done', 'reachable')), 'done', 'a reachable target is done after one observation');
SELECT throws_ok($$ SELECT public.close_link_checks(current_setting('test.run')::uuid, 'BROKEN') $$, '22023', NULL, 'unknown close reasons are rejected');
SELECT is(public.close_link_checks(current_setting('test.run')::uuid, 'NOT_COMPLETED'), 0, 'nothing is left open');

-- Summary ------------------------------------------------------------------------------------------
SELECT lives_ok($$ SELECT public.transition_analysis_run(current_setting('test.run')::uuid, 'running', 'aggregating') $$, 'aggregating');
SELECT throws_ok($$ SELECT * FROM public.claim_link_check(current_setting('test.run')::uuid, 'k4', true) $$, 'AT002', NULL,
  'no link check is claimed after verification ended');
SELECT lives_ok($$ SELECT public.write_run_summary(current_setting('test.run')::uuid) $$, 'summary written');
SELECT is((SELECT jsonb_build_object('broken', broken_links, 'eligible', link_targets_eligible, 'planned', link_targets_planned,
             'requests', link_check_requests, 'outcomes', link_checks_by_outcome, 'findings', findings_total)
           FROM public.analysis_run_summaries WHERE run_id = current_setting('test.run')::uuid),
  '{"broken": 1, "eligible": 2, "planned": 2, "requests": 2, "outcomes": {"confirmed_broken": 1, "reachable": 1}, "findings": 0}'::jsonb,
  'the summary counts link checks and own HTTP requests; no site findings are created yet');
SELECT is((SELECT count(*)::integer FROM public.provider_usage WHERE run_id = current_setting('test.run')::uuid AND operation <> 'scrape'), 0,
  'link check requests never appear as provider (Firecrawl) usage');

-- Close reasons and run end --------------------------------------------------------------------------
SELECT lives_ok($$ SELECT public.transition_analysis_run(current_setting('test.run')::uuid, 'running', 'saving') $$, 'saving');
SELECT lives_ok($$ SELECT public.transition_analysis_run(current_setting('test.run')::uuid, 'succeeded', 'completed') $$, 'run 1 completed');

SELECT set_config('test.run2', pg_temp.prepare_run(current_setting('test.project_m')::uuid, jsonb_build_array(
  pg_temp.link('https://m.example/x', true, false), pg_temp.link('https://m.example/y', true, false))), true);
SELECT is(public.plan_link_checks(current_setting('test.run2')::uuid, 200), 2, 'run 2 planned');
SELECT is((SELECT count(*)::integer FROM public.claim_link_check(current_setting('test.run2')::uuid, 'k9', true)), 1, 'one check held');
SELECT is(public.close_link_checks(current_setting('test.run2')::uuid, 'TIME_LIMIT'), 2, 'held and pending checks close');
SELECT is(pg_temp.checks(current_setting('test.run2')), '/x:done:budget_skipped:TIME_LIMIT,/y:done:budget_skipped:TIME_LIMIT'::text,
  'budget reasons close as budget_skipped');
SELECT is((SELECT count(*)::integer FROM public.analysis_url_checks WHERE run_id = current_setting('test.run2')::uuid AND lease_key IS NOT NULL), 0,
  'no lease survives closing');
SELECT lives_ok($$ SELECT public.transition_analysis_run(current_setting('test.run2')::uuid, 'failed', 'failed', 'RUN_CANCELLED') $$, 'run 2 cancelled');

SELECT set_config('test.run3', pg_temp.prepare_run(current_setting('test.project_m')::uuid, jsonb_build_array(
  pg_temp.link('https://m.example/x', true, false), pg_temp.link('https://m.example/y', true, false))), true);
SELECT is(public.plan_link_checks(current_setting('test.run3')::uuid, 1), 1, 'the limit bounds planning');
SELECT is((SELECT url FROM public.claim_link_check(current_setting('test.run3')::uuid, 'k10', true)), 'https://m.example/x', 'held');
SELECT is(public.record_link_check(current_setting('test.run3')::uuid, pg_temp.check_id(current_setting('test.run3'), 'https://m.example/x'),
  'k10', pg_temp.rec('broken_candidate', 410, 'awaiting_confirmation', NULL)), 'awaiting_confirmation', 'a 410 awaits confirmation');
SELECT lives_ok($$ SELECT public.transition_analysis_run(current_setting('test.run3')::uuid, 'failed', 'failed', 'RUN_CANCELLED') $$,
  'cancelled during the confirmation wait');
SELECT is(pg_temp.checks(current_setting('test.run3')), '/x:done:unchecked:RUN_ENDED'::text,
  'run end closes an awaiting candidate as unchecked, never broken');
SELECT throws_ok($$ SELECT * FROM public.claim_link_check(current_setting('test.run3')::uuid, 'k11', false) $$, 'AT002', NULL,
  'a cancelled run takes no further link checks');

-- Tenancy and service-role-only writes -----------------------------------------------------------------
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"clerk_link_a","role":"authenticated"}', true);
SELECT is((SELECT count(*)::integer FROM public.analysis_url_checks WHERE organization_id = current_setting('test.org_a')::uuid), 5,
  'members read their own link checks');
SELECT set_config('request.jwt.claims', '{"sub":"clerk_link_b","role":"authenticated"}', true);
SELECT is((SELECT count(*)::integer FROM public.analysis_url_checks WHERE organization_id = current_setting('test.org_a')::uuid), 0,
  'organization B cannot read A link checks');
SELECT throws_ok($$ SELECT * FROM public.claim_link_check(current_setting('test.run')::uuid, 'x', true) $$, '42501', NULL,
  'browser roles cannot claim link checks');
SELECT throws_ok($$ SELECT public.record_link_check(current_setting('test.run')::uuid, 1, 'x', '{}'::jsonb) $$, '42501', NULL,
  'browser roles cannot record link checks');
SELECT throws_ok($$ UPDATE public.analysis_url_checks SET outcome = 'reachable' $$, '42501', NULL, 'browser roles cannot change link checks');

SELECT * FROM finish();
ROLLBACK;
