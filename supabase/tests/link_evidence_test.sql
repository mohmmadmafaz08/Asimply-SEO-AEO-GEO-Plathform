BEGIN;

SELECT * FROM no_plan();

-- M4.5b review follow-up: adversarial link evidence. record_link_check must reject malformed or
-- contradictory observations (fields, status ranges, outcome consistency, refusals, request
-- evidence, counts) and confirm a broken link only from two valid 404/410 observations of the same
-- destination at least 30 s apart. Accepted evidence keeps the redirect chain.

CREATE FUNCTION pg_temp.req(p_method text, p_path text, p_status integer, p_error text DEFAULT NULL) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('method', p_method, 'url', 'https://e.example' || p_path, 'status', p_status, 'error', p_error);
$$;
-- A valid single GET 200 observation, overridden by p_patch.
CREATE FUNCTION pg_temp.obs(p_patch jsonb) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('outcome', 'reachable', 'method', 'get', 'status', 200, 'head_status', NULL,
    'final_url', 'https://e.example/t', 'hops', 0, 'error', NULL, 'refused', NULL,
    'requests', jsonb_build_array(pg_temp.req('get', '/t', 200))) || p_patch;
$$;
CREATE FUNCTION pg_temp.check_id(p_n integer) RETURNS bigint LANGUAGE sql AS $$
  SELECT id FROM public.analysis_url_checks WHERE run_id = current_setting('test.run')::uuid AND url = 'https://e.example/c' || p_n;
$$;
-- Records an observation on check p_n (held under 'k' with 10 counted requests); returns the new
-- state, or 'rejected:<sqlstate>'.
CREATE FUNCTION pg_temp.try(p_n integer, p_obs jsonb, p_state text, p_outcome text, p_code text DEFAULT NULL,
  p_expected integer DEFAULT 0) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  RETURN public.record_link_check(current_setting('test.run')::uuid, pg_temp.check_id(p_n), 'k', p_expected,
    jsonb_build_object('observation', p_obs, 'state', p_state, 'outcome', p_outcome, 'error_code', p_code));
EXCEPTION WHEN others THEN
  RETURN 'rejected:' || SQLSTATE;
END;
$$;
GRANT EXECUTE ON FUNCTION pg_temp.req(text, text, integer, text), pg_temp.obs(jsonb), pg_temp.check_id(integer),
  pg_temp.try(integer, jsonb, text, text, text, integer) TO service_role;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"clerk_evidence","role":"authenticated"}', true);
SELECT set_config('test.org', public.create_organization('Evidence Org', 'SMB')::text, true);
WITH p AS (INSERT INTO public.projects (organization_id, name, domain, normalized_url, verification_method)
  VALUES (current_setting('test.org')::uuid, 'Evidence site', 'e.example', 'https://e.example/', 'html_meta') RETURNING id)
SELECT set_config('test.project', (SELECT id::text FROM p), true);
SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
UPDATE public.projects SET verification_status = 'verified', verified_at = now() WHERE id = current_setting('test.project')::uuid;
INSERT INTO public.business_contexts (project_id, industry, target_locations, products_services, target_audience, competitor_urls)
VALUES (current_setting('test.project')::uuid, 'Software', ARRAY['India'], ARRAY['Apps'], 'Founders', ARRAY[]::text[]);
SELECT set_config('test.run', public.create_analysis_run(current_setting('test.project')::uuid, 'clerk_evidence', 'site') ->> 'run_id', true);
SELECT lives_ok($$ SELECT public.transition_analysis_run(current_setting('test.run')::uuid, 'running', 'discovering') $$, 'discovering');
SELECT lives_ok($$ SELECT public.transition_analysis_run(current_setting('test.run')::uuid, 'running', 'fetching') $$, 'fetching');
SELECT lives_ok($$ SELECT public.transition_analysis_run(current_setting('test.run')::uuid, 'running', 'verifying_links') $$, 'verifying links');
INSERT INTO public.analysis_url_checks (run_id, project_id, organization_id, url, url_hash, state, lease_key, requests)
SELECT id, project_id, organization_id, 'https://e.example/c' || n, sha256(convert_to('https://e.example/c' || n, 'UTF8')), 'leased', 'k', 10
FROM public.analysis_runs, generate_series(1, 40) AS n WHERE id = current_setting('test.run')::uuid;

-- Malformed evidence ----------------------------------------------------------------------------------
SELECT is(pg_temp.try(1, pg_temp.obs('{}') - 'hops', 'done', 'reachable'), 'rejected:22023', 'a missing field is rejected');
SELECT is(pg_temp.try(1, pg_temp.obs(jsonb_build_object('status', 999, 'requests', jsonb_build_array(pg_temp.req('get', '/t', 999)))),
  'done', 'inconclusive'), 'rejected:22023', 'an HTTP status outside 100-599 is rejected');
SELECT is(pg_temp.try(1, pg_temp.obs(jsonb_build_object('requests', jsonb_build_array(pg_temp.req('post', '/t', 200)))),
  'done', 'reachable'), 'rejected:22023', 'an unknown request method is rejected');
SELECT is(pg_temp.try(1, pg_temp.obs('{"refused": "nope"}'), 'done', 'reachable'), 'rejected:22023', 'an unknown refusal is rejected');
SELECT is(pg_temp.try(1, pg_temp.obs('{"hops": 4}'), 'done', 'redirected'), 'rejected:22023', 'more than 3 hops is rejected');
SELECT is(pg_temp.try(1, pg_temp.obs(jsonb_build_object('requests', (SELECT jsonb_agg(pg_temp.req('head', '/r' || i, 301)) FROM generate_series(1, 5) AS i)
  || jsonb_build_array(pg_temp.req('get', '/t', 200)))), 'done', 'redirected'), 'rejected:22023', 'more than 5 requests is rejected');
SELECT is(pg_temp.try(1, pg_temp.obs(jsonb_build_object('requests', jsonb_build_array(pg_temp.req('get', '/t', 200, 'WEBSITE_TIMEOUT')))),
  'done', 'reachable'), 'rejected:22023', 'a request with both a status and an error is rejected');
SELECT is(pg_temp.try(1, pg_temp.obs(jsonb_build_object('requests', jsonb_build_array(
  jsonb_build_object('method', 'get', 'url', 'https://user:pw@e.example/t', 'status', 200, 'error', NULL)))), 'done', 'reachable'),
  'rejected:22023', 'credentials in an evidence URL are rejected');
SELECT is(pg_temp.try(1, pg_temp.obs('{"final_url": "https://e.example/t#frag"}'), 'done', 'reachable'), 'rejected:22023',
  'a fragment in an evidence URL is rejected');
SELECT is(pg_temp.try(1, pg_temp.obs('{"final_url": "javascript:alert(1)"}'), 'done', 'reachable'), 'rejected:22023',
  'a non-http URL is rejected');

-- Contradictory evidence ------------------------------------------------------------------------------
SELECT is(pg_temp.try(1, pg_temp.obs(jsonb_build_object('status', 404, 'requests', jsonb_build_array(pg_temp.req('get', '/t', 404)))),
  'done', 'reachable'), 'rejected:22023', 'reachable with HTTP 404 is rejected');
SELECT is(pg_temp.try(1, pg_temp.obs('{"outcome": "reachable", "status": 404}'), 'done', 'reachable'), 'rejected:22023',
  'a top-level status that differs from the last request is rejected');
SELECT is(pg_temp.try(1, pg_temp.obs('{"outcome": "reachable", "refused": "budget"}'), 'done', 'reachable'), 'rejected:22023',
  'a budget refusal reported as reachable is rejected');
SELECT is(pg_temp.try(1, pg_temp.obs(jsonb_build_object('outcome', 'broken_candidate', 'method', 'head', 'status', 404,
  'requests', jsonb_build_array(pg_temp.req('head', '/t', 404)))), 'awaiting_confirmation', NULL), 'rejected:22023',
  'a HEAD 404 without the GET fallback is not a broken candidate');
SELECT is(pg_temp.try(1, pg_temp.obs(jsonb_build_object('outcome', 'redirected', 'hops', 0,
  'requests', jsonb_build_array(pg_temp.req('get', '/t', 301), pg_temp.req('get', '/u', 200)))), 'done', 'redirected'), 'rejected:22023',
  'hops must match the redirects followed');
SELECT is(pg_temp.try(1, pg_temp.obs(jsonb_build_object('outcome', 'reachable', 'method', 'head', 'status', 200,
  'requests', jsonb_build_array(pg_temp.req('get', '/t', 200), pg_temp.req('head', '/t', 200)))), 'done', 'reachable'), 'rejected:22023',
  'a request that neither redirected nor fell back cannot be followed by another');
SELECT is(pg_temp.try(1, pg_temp.obs(jsonb_build_object('outcome', 'temporarily_unreachable', 'status', NULL, 'error', 'WEBSITE_TIMEOUT',
  'requests', jsonb_build_array(pg_temp.req('get', '/t', NULL, 'WEBSITE_TIMEOUT')))), 'done', 'temporarily_unreachable', NULL), 'rejected:22023',
  'the error code must match the evidence');
SELECT is(pg_temp.try(1, pg_temp.obs('{}'), 'done', 'broken_candidate'), 'rejected:22023', 'broken_candidate is never a final outcome');
SELECT is(pg_temp.try(2, pg_temp.obs('{}'), 'done', 'reachable', NULL, 0), 'done', 'valid evidence is accepted');
UPDATE public.analysis_url_checks SET requests = 0, state = 'leased', lease_key = 'k' WHERE id = pg_temp.check_id(3);
SELECT is(pg_temp.try(3, pg_temp.obs('{}'), 'done', 'reachable'), 'rejected:22023', 'requests in the evidence must have been counted');

-- Accepted evidence keeps the chain -------------------------------------------------------------------
SELECT is(pg_temp.try(4, pg_temp.obs(jsonb_build_object('outcome', 'redirected', 'hops', 1, 'head_status', 405, 'final_url', 'https://e.example/u',
  'requests', jsonb_build_array(pg_temp.req('head', '/t', 405), pg_temp.req('get', '/t', 301), pg_temp.req('get', '/u', 200)))),
  'done', 'redirected'), 'done', 'HEAD 405, GET fallback, then a followed redirect');
SELECT is((SELECT string_agg((r ->> 'method') || ' ' || replace(r ->> 'url', 'https://e.example', '') || ' ' || (r ->> 'status'), ', ')
           FROM public.analysis_url_checks, jsonb_array_elements(observations -> 0 -> 'requests') AS r WHERE id = pg_temp.check_id(4)),
  'head /t 405, get /t 301, get /u 200', 'every request keeps its URL, method and status');
SELECT is(pg_temp.try(5, pg_temp.obs(jsonb_build_object('outcome', 'out_of_scope', 'method', 'head', 'status', 302, 'hops', 1,
  'final_url', 'https://other.example/landing', 'refused', 'scope', 'requests', jsonb_build_array(pg_temp.req('head', '/t', 302)))),
  'done', 'out_of_scope'), 'done', 'an off-site redirect is a scope refusal after the redirect');
SELECT is(pg_temp.try(6, pg_temp.obs(jsonb_build_object('outcome', 'inconclusive', 'method', 'head', 'status', 301, 'hops', 1, 'error', 'REDIRECT_LOOP',
  'requests', jsonb_build_array(pg_temp.req('head', '/t', 301), pg_temp.req('head', '/u', 301)))), 'done', 'inconclusive', 'REDIRECT_LOOP'),
  'done', 'a redirect loop is inconclusive');

-- Confirmation ----------------------------------------------------------------------------------------
CREATE FUNCTION pg_temp.broken(p_final text, p_hops integer) RETURNS jsonb LANGUAGE sql AS $$
  SELECT pg_temp.obs(jsonb_build_object('outcome', 'broken_candidate', 'status', 404, 'hops', p_hops, 'final_url', 'https://e.example' || p_final,
    'requests', CASE WHEN p_hops = 0 THEN jsonb_build_array(pg_temp.req('head', p_final, 404), pg_temp.req('get', p_final, 404))
      ELSE jsonb_build_array(pg_temp.req('head', '/t', 301), pg_temp.req('head', p_final, 404), pg_temp.req('get', p_final, 404)) END));
$$;
GRANT EXECUTE ON FUNCTION pg_temp.broken(text, integer) TO service_role;
-- Puts check p_n back in the lease after its first observation, as if p_seconds had passed.
CREATE FUNCTION pg_temp.age(p_n integer, p_seconds integer, p_confirm_due boolean) RETURNS void LANGUAGE sql AS $$
  UPDATE public.analysis_url_checks SET state = 'leased', lease_key = 'k',
    confirm_after = CASE WHEN p_confirm_due THEN now() - interval '1 second' ELSE confirm_after END,
    observations = jsonb_set(observations, '{0,observed_at}', to_jsonb(now() - make_interval(secs => p_seconds)))
  WHERE id = pg_temp.check_id(p_n);
$$;
GRANT EXECUTE ON FUNCTION pg_temp.age(integer, integer, boolean) TO service_role;

SELECT is(pg_temp.try(10, pg_temp.broken('/t', 0), 'awaiting_confirmation', NULL), 'awaiting_confirmation', 'first 404');
SELECT pg_temp.age(10, 10, true);
SELECT is(pg_temp.try(10, pg_temp.broken('/t', 0), 'done', 'confirmed_broken', NULL, 1), 'rejected:22023',
  'a second 404 only 10 s after the first does not confirm, even if confirm_after was moved');
SELECT is(pg_temp.try(11, pg_temp.broken('/t', 0), 'awaiting_confirmation', NULL), 'awaiting_confirmation', 'first 404');
SELECT pg_temp.age(11, 31, false);
SELECT is(pg_temp.try(11, pg_temp.broken('/t', 0), 'done', 'confirmed_broken', NULL, 1), 'rejected:22023',
  'nor before confirm_after');
SELECT is(pg_temp.try(12, pg_temp.broken('/x', 1), 'awaiting_confirmation', NULL), 'awaiting_confirmation', 'first 404 through a redirect');
SELECT pg_temp.age(12, 31, true);
SELECT is(pg_temp.try(12, pg_temp.broken('/y', 1), 'done', 'confirmed_broken', NULL, 1), 'rejected:22023',
  'a redirect that now reaches another broken page does not confirm');
SELECT is(pg_temp.try(12, pg_temp.broken('/x', 1), 'done', 'inconclusive', 'DESTINATION_CHANGED', 1), 'rejected:22023',
  'DESTINATION_CHANGED needs a different destination');
SELECT is(pg_temp.try(12, pg_temp.broken('/y', 1), 'done', 'inconclusive', 'DESTINATION_CHANGED', 1), 'done', 'it is inconclusive');
SELECT is(pg_temp.try(13, pg_temp.broken('/x', 1), 'awaiting_confirmation', NULL), 'awaiting_confirmation', 'first 404 through a redirect');
SELECT pg_temp.age(13, 31, true);
SELECT is(pg_temp.try(13, pg_temp.obs(jsonb_build_object('outcome', 'access_restricted', 'status', 403,
  'requests', jsonb_build_array(pg_temp.req('get', '/x', 403)))), 'done', 'confirmed_broken', NULL, 1), 'rejected:22023',
  'a 403 second observation never confirms');
SELECT is(pg_temp.try(13, pg_temp.broken('/x', 1), 'done', 'confirmed_broken', NULL, 0), 'leased',
  'a duplicate that claimed before the first observation is ignored');
SELECT is(pg_temp.try(13, pg_temp.broken('/x', 1), 'done', 'confirmed_broken', NULL, 1), 'done', 'two valid 404 observations 30 s apart confirm');
SELECT is((SELECT outcome || ':' || broken_via_redirect::text || ':' || jsonb_array_length(observations) FROM public.analysis_url_checks
           WHERE id = pg_temp.check_id(13)), 'confirmed_broken:true:2', 'a link that redirects to a broken page is marked as such');
SELECT is(pg_temp.try(13, pg_temp.broken('/x', 1), 'done', 'confirmed_broken', NULL, 2), 'done', 'a third record changes nothing');
SELECT is((SELECT jsonb_array_length(observations) FROM public.analysis_url_checks WHERE id = pg_temp.check_id(13)), 2, 'at most two observations');
SELECT throws_ok($$ UPDATE public.analysis_url_checks SET broken_via_redirect = true WHERE id = pg_temp.check_id(2) $$, '23514', NULL,
  'only confirmed broken links carry the redirect flag');

SELECT * FROM finish();
ROLLBACK;
