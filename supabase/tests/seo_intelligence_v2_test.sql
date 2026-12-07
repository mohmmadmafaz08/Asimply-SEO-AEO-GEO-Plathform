BEGIN;

SELECT * FROM no_plan();

-- M5 seo-v2: change detection between equal periods (seo_changes), evidence thresholds (seo_settings), Google URL
-- Inspection storage, cache and quota (gsc_url_inspections, gsc_inspection_usage), the new recommendation fields, and
-- tenant isolation and column grants for all of them.

CREATE FUNCTION pg_temp.errcode(p_sql text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE p_sql;
  RETURN 'none';
EXCEPTION WHEN others THEN
  RETURN SQLSTATE || ':' || split_part(SQLERRM, ':', 1);
END;
$$;
CREATE FUNCTION pg_temp.h(p_value text) RETURNS bytea LANGUAGE sql AS $$ SELECT sha256(convert_to(p_value, 'UTF8')) $$;
CREATE FUNCTION pg_temp.hx(p_value text) RETURNS text LANGUAGE sql AS $$ SELECT encode(sha256(convert_to(p_value, 'UTF8')), 'hex') $$;
CREATE FUNCTION pg_temp.walk(p_call text, p_limit integer, p_field text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE
  cursor_value text;
  page jsonb;
  collected text[] := '{}';
BEGIN
  LOOP
    EXECUTE format(p_call, quote_nullable(cursor_value), p_limit) INTO page;
    collected := collected || array(SELECT item ->> p_field FROM jsonb_array_elements(page -> 'items') WITH ORDINALITY AS x(item, n) ORDER BY n);
    cursor_value := page ->> 'next_cursor';
    EXIT WHEN cursor_value IS NULL;
  END LOOP;
  RETURN array_to_string(collected, ',');
END;
$$;
DO $$
DECLARE fn regprocedure;
BEGIN
  FOR fn IN SELECT p.oid::regprocedure FROM pg_proc p WHERE p.pronamespace = pg_my_temp_schema() LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role, authenticated, anon', fn);
  END LOOP;
END $$;

-- Tenants: A (owner clerk_v2_a, viewer clerk_v2_v), B (owner clerk_v2_b) ------------------------------------------
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"clerk_v2_a","role":"authenticated"}', true);
SELECT set_config('test.org', public.create_organization('SEO v2 Org', 'Agency')::text, true);
WITH p AS (INSERT INTO public.projects (organization_id, name, domain, normalized_url, verification_method)
  VALUES (current_setting('test.org')::uuid, 'v2 site', 'v.example', 'https://v.example/', 'html_meta') RETURNING id)
SELECT set_config('test.project', (SELECT id::text FROM p), true);
SELECT set_config('request.jwt.claims', '{"sub":"clerk_v2_b","role":"authenticated"}', true);
SELECT set_config('test.org_b', public.create_organization('Other v2 Org', 'SMB')::text, true);
WITH p AS (INSERT INTO public.projects (organization_id, name, domain, normalized_url, verification_method)
  VALUES (current_setting('test.org_b')::uuid, 'Other v2 site', 'w.example', 'https://w.example/', 'html_meta') RETURNING id)
SELECT set_config('test.project_b', (SELECT id::text FROM p), true);
RESET ROLE;
INSERT INTO public.organization_members (organization_id, user_id, role) VALUES (current_setting('test.org')::uuid, 'clerk_v2_v', 'viewer');

-- Data (service role) ----------------------------------------------------------------------------------------------
SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
INSERT INTO public.gsc_connections (project_id, organization_id, status, property_url, property_type, permission_level, granted_scope,
  refresh_token_ciphertext, refresh_token_nonce, key_version, connected_by, property_selected_at)
VALUES (current_setting('test.project')::uuid, current_setting('test.org')::uuid, 'active', 'https://v.example/', 'url_prefix', 'siteOwner',
  'https://www.googleapis.com/auth/webmasters.readonly', '\x0102030405'::bytea, '\x000102030405060708090a0b'::bytea, 1, 'clerk_v2_a', now());
INSERT INTO public.gsc_connections (project_id, organization_id, status, property_url, property_type, permission_level,
  refresh_token_ciphertext, refresh_token_nonce, key_version, connected_by, property_selected_at)
VALUES (current_setting('test.project_b')::uuid, current_setting('test.org_b')::uuid, 'active', 'https://w.example/', 'url_prefix', 'siteOwner',
  '\x09'::bytea, '\x000102030405060708090a0b'::bytea, 1, 'clerk_v2_b', now());

-- Every day of 2026-11-01..14 fetched; current 11-08..14, previous 11-01..07.
INSERT INTO public.gsc_fetched_days (project_id, organization_id, search_type, dimension_set, date, rows)
SELECT current_setting('test.project')::uuid, current_setting('test.org')::uuid, 'web', ds, d::date, 1
FROM generate_series('2026-11-01'::date, '2026-11-14'::date, interval '1 day') AS d, unnest(array['date', 'query', 'page', 'query_page']) AS ds;
INSERT INTO public.gsc_daily_totals (project_id, organization_id, search_type, date, clicks, impressions, position)
SELECT current_setting('test.project')::uuid, current_setting('test.org')::uuid, 'web', d::date, CASE WHEN d < '2026-11-08' THEN 5 ELSE 4 END, 100, 5.0
FROM generate_series('2026-11-01'::date, '2026-11-14'::date, interval '1 day') AS d;

-- buy widgets: 20 -> 8 clicks (loss) · widget prices: 2 -> 6 (gain) · widget guide: current only (new)
-- · v example login: previous only (lost) · tiny: 3 impressions (below the minimum of 10) · steady: unchanged.
INSERT INTO public.gsc_dimension_daily (project_id, organization_id, search_type, dimension, date, key, key2, page_key_hash, clicks, impressions, position)
SELECT current_setting('test.project')::uuid, current_setting('test.org')::uuid, 'web', v.dim, v.d::date, v.k, NULL, v.pk, v.c, v.i, v.p FROM (VALUES
  ('query', '2026-11-02', 'buy widgets', NULL::bytea, 20, 200, 3.0),
  ('query', '2026-11-08', 'buy widgets', NULL, 3, 100, 2.0),
  ('query', '2026-11-09', 'buy widgets', NULL, 5, 300, 10.0),
  ('query', '2026-11-03', 'widget prices', NULL, 2, 20, 9.0),
  ('query', '2026-11-10', 'widget prices', NULL, 6, 60, 7.0),
  ('query', '2026-11-11', 'widget guide', NULL, 1, 50, 12.0),
  ('query', '2026-11-04', 'v example login', NULL, 7, 10, 1.0),
  ('query', '2026-11-12', 'tiny', NULL, 0, 3, 40.0),
  ('query', '2026-11-05', 'steady', NULL, 1, 30, 5.0),
  ('query', '2026-11-12', 'steady', NULL, 1, 30, 5.0),
  ('page', '2026-11-02', 'https://v.example/widgets?session=abc123', pg_temp.h('https://v.example/widgets'), 20, 200, 3.0),
  ('page', '2026-11-09', 'https://v.example/widgets?session=abc123', pg_temp.h('https://v.example/widgets'), 8, 400, 8.0)
) AS v(dim, d, k, pk, c, i, p);
INSERT INTO public.gsc_dimension_daily (project_id, organization_id, search_type, dimension, date, key, clicks, impressions, position)
VALUES (current_setting('test.project_b')::uuid, current_setting('test.org_b')::uuid, 'web', 'query', '2026-11-09', 'buy widgets', 99, 999, 1.0);

-- Change detection (member reads) ---------------------------------------------------------------------------------
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"clerk_v2_v","role":"authenticated"}', true);
SELECT set_config('test.losses', public.seo_changes(current_setting('test.project')::uuid, 'web', 'query', 'losses', '2026-11-08', '2026-11-14',
  '2026-11-01', '2026-11-07')::text, true);
SELECT is(current_setting('test.losses')::jsonb -> 'counts', '{"gains": 1, "losses": 1, "new": 1, "lost": 1, "unchanged": 1}'::jsonb,
  'a viewer sees gains, losses, new, lost and unchanged; rows below 10 impressions in both periods are left out');
SELECT is(current_setting('test.losses')::jsonb #> '{items,0}', jsonb_build_object('key', 'buy widgets', 'key_hash', pg_temp.hx('buy widgets'),
  'page_key', null, 'kind', 'losses', 'current', '{"clicks": 8, "impressions": 400, "ctr": 0.02, "position": 8.00}'::jsonb,
  'previous', '{"clicks": 20, "impressions": 200, "ctr": 0.1, "position": 3.00}'::jsonb),
  'a loss carries both periods: summed clicks and impressions, CTR from totals, impression-weighted position');
SELECT is(current_setting('test.losses')::jsonb ->> 'comparable', 'true', 'every day of both periods fetched: comparable');
SELECT is(current_setting('test.losses')::jsonb -> 'row_sums', '{"current_clicks": 16, "current_impressions": 543, "previous_clicks": 30, "previous_impressions": 260}'::jsonb,
  'row sums are reported beside the property totals');
SELECT is(current_setting('test.losses')::jsonb #>> '{property,clicks}', '28',
  'property totals include clicks Google does not attribute to any listed query (28 vs 16)');
SELECT is((public.seo_changes(current_setting('test.project')::uuid, 'web', 'query', 'new', '2026-11-08', '2026-11-14', '2026-11-01', '2026-11-07')
  #> '{items,0}') - 'key_hash'::text, '{"key": "widget guide", "page_key": null, "kind": "new", "current": {"clicks": 1, "impressions": 50, "ctr": 0.02, "position": 12.00}, "previous": null}'::jsonb,
  'a new query has no previous values (null, not zero)');
SELECT is(public.seo_changes(current_setting('test.project')::uuid, 'web', 'query', 'lost', '2026-11-08', '2026-11-14', '2026-11-01', '2026-11-07')
  #>> '{items,0,key}', 'v example login', 'a query shown only in the previous period is lost');
SELECT is(public.seo_changes(current_setting('test.project')::uuid, 'web', 'query', 'gains', '2026-11-08', '2026-11-14', '2026-11-01', '2026-11-07', 0)
  -> 'counts' ->> 'new', '2', 'a minimum of 0 impressions includes the tiny query');
SELECT is(public.seo_changes(current_setting('test.project')::uuid, 'web', 'page', 'losses', '2026-11-08', '2026-11-14', '2026-11-01', '2026-11-07')
  #>> '{items,0,key}', 'https://v.example/widgets?session=***', 'page changes use masked URLs keyed by the normalized page key');
SELECT is(public.seo_changes(current_setting('test.project')::uuid, 'web', 'page', 'losses', '2026-11-08', '2026-11-14', '2026-11-01', '2026-11-07')
  #>> '{items,0,page_key}', pg_temp.hx('https://v.example/widgets'), 'page changes link to the page detail by key');
SELECT is(pg_temp.walk($$SELECT public.seo_changes(current_setting('test.project')::uuid, 'web', 'query', 'gains', '2026-11-08', '2026-11-14',
  '2026-11-01', '2026-11-07', 0, %s, %s)$$, 1, 'key'), 'widget prices', 'cursor walk over gains');
SELECT is(pg_temp.errcode($$SELECT public.seo_changes(current_setting('test.project')::uuid, 'web', 'query', 'losses', '2026-11-08', '2026-11-14', NULL, NULL)$$),
  '22023:INVALID_RANGE', 'change detection needs a comparison range');
SELECT is(pg_temp.errcode($$SELECT public.seo_changes(current_setting('test.project')::uuid, 'web', 'query', 'losses', '2026-11-08', '2026-11-14', '2026-11-01', '2026-11-03')$$),
  '22023:INVALID_RANGE', 'the comparison period must have the same length');
SELECT is(pg_temp.errcode($$SELECT public.seo_changes(current_setting('test.project')::uuid, 'web', 'country', 'losses', '2026-11-08', '2026-11-14', '2026-11-01', '2026-11-07')$$),
  '22023:INVALID_FILTER', 'only queries and pages');
SELECT is(pg_temp.errcode($$SELECT public.seo_changes(current_setting('test.project')::uuid, 'web', 'query', 'everything', '2026-11-08', '2026-11-14', '2026-11-01', '2026-11-07')$$),
  '22023:INVALID_FILTER', 'unknown kinds are refused');
SELECT is(pg_temp.errcode($$SELECT public.seo_changes(current_setting('test.project')::uuid, 'web', 'query', 'losses', '2026-11-08', '2026-11-14', '2026-11-01', '2026-11-07', 10,
  (public.seo_changes(current_setting('test.project')::uuid, 'web', 'query', 'new', '2026-11-08', '2026-11-14', '2026-11-01', '2026-11-07', 0, NULL, 1) ->> 'next_cursor'))$$),
  '22023:INVALID_CURSOR', 'a cursor is bound to its kind');
SELECT set_config('request.jwt.claims', '{"sub":"clerk_v2_b","role":"authenticated"}', true);
SELECT is(public.seo_changes(current_setting('test.project')::uuid, 'web', 'query', 'losses', '2026-11-08', '2026-11-14', '2026-11-01', '2026-11-07') ->> 'status',
  'not_found', 'another tenant gets not_found, never data');
RESET ROLE;

-- Missing or truncated days make the comparison not comparable.
UPDATE public.gsc_fetched_days SET truncated = true
WHERE project_id = current_setting('test.project')::uuid AND dimension_set = 'query' AND date = '2026-11-03';
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"clerk_v2_a","role":"authenticated"}', true);
SELECT is(public.seo_changes(current_setting('test.project')::uuid, 'web', 'query', 'lost', '2026-11-08', '2026-11-14', '2026-11-01', '2026-11-07') ->> 'comparable',
  'false', 'a truncated day in either period: new and lost may be artefacts');
RESET ROLE;
DELETE FROM public.gsc_fetched_days WHERE project_id = current_setting('test.project')::uuid AND dimension_set = 'query' AND date = '2026-11-12';
SET LOCAL ROLE authenticated;
SELECT is(public.seo_changes(current_setting('test.project')::uuid, 'web', 'query', 'lost', '2026-11-08', '2026-11-14', '2026-11-01', '2026-11-07')
  #>> '{coverage,days_fetched}', '6', 'coverage of the current period reports the missing day');
RESET ROLE;

-- Thresholds -------------------------------------------------------------------------------------------------------
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"clerk_v2_a","role":"authenticated"}', true);
SELECT is(pg_temp.errcode($$SELECT public.seo_save_settings(current_setting('test.project')::uuid, '{}', 'clerk_v2_a')$$), '42501:permission denied for function seo_save_settings',
  'even an owner cannot call the settings writer directly (the function checks the role, then calls it as service_role)');
SELECT is(pg_temp.errcode($$INSERT INTO public.seo_settings (project_id, organization_id, thresholds, updated_by)
  VALUES (current_setting('test.project')::uuid, current_setting('test.org')::uuid, '{}', 'clerk_v2_a')$$), '42501:permission denied for table seo_settings',
  'no direct writes to settings');
RESET ROLE;
SET LOCAL ROLE service_role;
SELECT is(public.seo_save_settings(current_setting('test.project')::uuid, '{"min_query_impressions": 40, "change_drop_ratio": 0.5}', 'clerk_v2_a')
  -> 'thresholds', '{"min_query_impressions": 40, "change_drop_ratio": 0.5}'::jsonb, 'valid overrides are saved');
SELECT is(pg_temp.errcode($$SELECT public.seo_save_settings(current_setting('test.project')::uuid, '{"min_query_impressions": 5}', 'x')$$),
  '22023:invalid thresholds', 'values below the bound are refused');
SELECT is(pg_temp.errcode($$SELECT public.seo_save_settings(current_setting('test.project')::uuid, '{"min_query_impressions": 40.5}', 'x')$$),
  '22023:invalid thresholds', 'counts must be whole numbers');
SELECT is(pg_temp.errcode($$SELECT public.seo_save_settings(current_setting('test.project')::uuid, '{"bogus": 50}', 'x')$$),
  '22023:invalid thresholds', 'unknown keys are refused');
SELECT is(pg_temp.errcode($$SELECT public.seo_save_settings(current_setting('test.project')::uuid, '{"change_drop_ratio": "0.5"}', 'x')$$),
  '22023:invalid thresholds', 'values must be numbers');
SELECT is(pg_temp.errcode($$UPDATE public.seo_settings SET thresholds = '{"striking_max_position": 10}' WHERE project_id = current_setting('test.project')::uuid$$),
  '23514:new row for relation "seo_settings" violates check constraint "seo_settings_thresholds_check"', 'the table check repeats the validation');
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"clerk_v2_v","role":"authenticated"}', true);
SELECT is(public.seo_status(current_setting('test.project')::uuid) #> '{settings,thresholds}', '{"min_query_impressions": 40, "change_drop_ratio": 0.5}'::jsonb,
  'members read the saved thresholds through the status');
SELECT is(has_column_privilege('authenticated', 'public.seo_settings', 'updated_by', 'SELECT'), false, 'who changed the thresholds is not readable');
SELECT set_config('request.jwt.claims', '{"sub":"clerk_v2_b","role":"authenticated"}', true);
SELECT is((SELECT count(*)::integer FROM public.seo_settings), 0, 'another tenant reads no settings row');
RESET ROLE;

-- URL Inspection: reservation, cache, quota, storage ------------------------------------------------------------
SET LOCAL ROLE service_role;
SELECT set_config('test.key', pg_temp.hx('https://v.example/widgets'), true);
SELECT is(public.seo_reserve_inspection(current_setting('test.project')::uuid, decode(current_setting('test.key'), 'hex'), false) ->> 'reserved', 'true',
  'the first inspection is reserved against the quota');
SELECT is((SELECT count(*)::integer FROM public.gsc_inspection_usage WHERE project_id = current_setting('test.project')::uuid), 1, 'one request counted');
SELECT public.seo_store_inspection(current_setting('test.project')::uuid, decode(current_setting('test.key'), 'hex'), 'clerk_v2_a', jsonb_build_object(
  'page_url', 'https://v.example/widgets?session=abc123', 'verdict', 'NEUTRAL', 'coverage_state', 'Excluded by noindex tag',
  'indexing_state', 'BLOCKED_BY_META_TAG', 'robots_txt_state', 'ALLOWED', 'page_fetch_state', 'SUCCESSFUL', 'crawled_as', 'MOBILE',
  'last_crawl_time', '2026-11-30T10:00:00Z', 'google_canonical', 'https://v.example/widgets?token=sekrit', 'user_canonical', 'https://v.example/widgets',
  'canonical_match', false));
SELECT is(public.seo_reserve_inspection(current_setting('test.project')::uuid, decode(current_setting('test.key'), 'hex'), false) ->> 'cached', 'true',
  'a result younger than 24 hours is served from the cache');
SELECT is(public.seo_reserve_inspection(current_setting('test.project')::uuid, decode(current_setting('test.key'), 'hex'), true) ->> 'cached', 'true',
  'a forced refresh within one hour is still served from the cache');
SELECT is((SELECT count(*)::integer FROM public.gsc_inspection_usage WHERE project_id = current_setting('test.project')::uuid), 1, 'cache hits are not counted');
UPDATE public.gsc_url_inspections SET inspected_at = now() - interval '2 hours' WHERE project_id = current_setting('test.project')::uuid;
SELECT is(public.seo_reserve_inspection(current_setting('test.project')::uuid, decode(current_setting('test.key'), 'hex'), true) ->> 'reserved', 'true',
  'a forced refresh after one hour makes a request');
SELECT is(public.seo_reserve_inspection(current_setting('test.project')::uuid, decode(current_setting('test.key'), 'hex'), false) ->> 'cached', 'true',
  'without force the 2-hour-old result is still fresh');
INSERT INTO public.gsc_inspection_usage (project_id, organization_id)
SELECT current_setting('test.project')::uuid, current_setting('test.org')::uuid FROM generate_series(1, 98);
SELECT is(pg_temp.errcode($$SELECT public.seo_reserve_inspection(current_setting('test.project')::uuid, decode(pg_temp.hx('https://v.example/other'), 'hex'), false)$$),
  'IQ001:URL inspection limit reached (100 per project in 24 hours)', 'the 101st request in 24 hours is refused');
SELECT is(public.seo_reserve_inspection(current_setting('test.project')::uuid, decode(current_setting('test.key'), 'hex'), false) ->> 'cached', 'true',
  'cached results are still served at the limit');
UPDATE public.gsc_inspection_usage SET used_at = now() - interval '25 hours' WHERE project_id = current_setting('test.project')::uuid;
SELECT is(public.seo_reserve_inspection(current_setting('test.project')::uuid, decode(pg_temp.hx('https://v.example/other'), 'hex'), false) ->> 'reserved', 'true',
  'the quota is a rolling 24 hours');
SELECT is(pg_temp.errcode($$SELECT public.seo_reserve_inspection(current_setting('test.project_b')::uuid, decode(pg_temp.hx('x'), 'hex'), false)$$), 'none',
  'tenant B has its own quota');
UPDATE public.gsc_connections SET status = 'reauth_required', refresh_token_ciphertext = NULL, refresh_token_nonce = NULL, key_version = NULL
WHERE project_id = current_setting('test.project_b')::uuid;
SELECT is(pg_temp.errcode($$SELECT public.seo_reserve_inspection(current_setting('test.project_b')::uuid, decode(pg_temp.hx('x'), 'hex'), false)$$),
  'SC001:Search Console is not connected with a selected property', 'no inspection without an active connection');
SELECT public.seo_inspection_failed(current_setting('test.project')::uuid, decode(current_setting('test.key'), 'hex'), 'GSC_QUOTA_EXCEEDED');
SELECT is((SELECT verdict || '/' || last_error_code FROM public.gsc_url_inspections WHERE project_id = current_setting('test.project')::uuid), 'NEUTRAL/GSC_QUOTA_EXCEEDED',
  'a failed refresh keeps the last result and records the error');
SELECT is(pg_temp.errcode($$SELECT public.seo_store_inspection(current_setting('test.project')::uuid, decode(pg_temp.hx('y'), 'hex'), 'a',
  '{"page_url": "javascript:alert(1)"}')$$), '23514:new row for relation "gsc_url_inspections" violates check constraint "gsc_url_inspections_page_url_check"',
  'only http(s) page URLs are stored');
SELECT is(pg_temp.errcode($$SELECT public.seo_store_inspection(current_setting('test.project')::uuid, decode(pg_temp.hx('y'), 'hex'), 'a',
  '{"page_url": "https://v.example/y", "verdict": "MAYBE"}')$$), '23514:new row for relation "gsc_url_inspections" violates check constraint "gsc_url_inspections_verdict_check"',
  'only Google verdict values are stored');
RESET ROLE;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"clerk_v2_v","role":"authenticated"}', true);
SELECT is(pg_temp.errcode($$SELECT public.seo_reserve_inspection(current_setting('test.project')::uuid, decode(current_setting('test.key'), 'hex'), true)$$),
  '42501:permission denied for function seo_reserve_inspection', 'browsers cannot reserve inspections');
SELECT is(pg_temp.errcode($$SELECT count(*) FROM public.gsc_inspection_usage$$), '42501:permission denied for table gsc_inspection_usage',
  'the quota table is not readable');
SELECT set_config('test.page', public.seo_page(current_setting('test.project')::uuid, 'web', current_setting('test.key'), '2026-11-08', '2026-11-14')::text, true);
SELECT is(current_setting('test.page')::jsonb #>> '{inspection,verdict}', 'NEUTRAL', 'the page detail carries Google''s stored verdict');
SELECT is(current_setting('test.page')::jsonb #>> '{inspection,google_canonical}', 'https://v.example/widgets?token=***', 'canonical URLs are masked');
SELECT is(current_setting('test.page')::jsonb #>> '{inspection,url}', 'https://v.example/widgets?session=***', 'the inspected URL is masked');
SELECT ok(current_setting('test.page') NOT LIKE '%sekrit%' AND current_setting('test.page') NOT LIKE '%abc123%', 'no raw value in the page detail');
SELECT is(current_setting('test.page')::jsonb #>> '{inspection,canonical_match}', 'false', 'the canonical comparison was made on the raw values');
SELECT is(pg_temp.errcode($$SELECT page_url FROM public.gsc_url_inspections$$), '42501:permission denied for table gsc_url_inspections',
  'the raw inspected URL is not readable');
SELECT is(pg_temp.errcode($$SELECT requested_by FROM public.gsc_url_inspections$$), '42501:permission denied for table gsc_url_inspections',
  'who requested an inspection is not readable');
SELECT is((public.seo_status(current_setting('test.project')::uuid) -> 'inspections') - 'last_inspected_at'::text, '{"total": 1, "by_verdict": {"NEUTRAL": 1}}'::jsonb,
  'the status counts stored inspections by verdict');
SELECT set_config('request.jwt.claims', '{"sub":"clerk_v2_b","role":"authenticated"}', true);
SELECT is((SELECT count(*)::integer FROM public.gsc_url_inspections), 0, 'another tenant reads no inspection');
SELECT is(public.seo_page(current_setting('test.project')::uuid, 'web', current_setting('test.key'), '2026-11-08', '2026-11-14') ->> 'status', 'not_found',
  'nor the page detail');
RESET ROLE;

-- Recommendations with the seo-v2 fields -------------------------------------------------------------------------
SET LOCAL ROLE service_role;
SELECT public.seo_store_insights(current_setting('test.project')::uuid, jsonb_build_object(
  'engine_version', 'seo-v2', 'classifier_version', 'intent-v1', 'extractor_version', 'content-v1', 'audit_run_id', null,
  'search_console_included', true, 'thresholds', '{"min_query_impressions": 40}'::jsonb,
  'period', jsonb_build_object('start', '2026-11-08', 'end', '2026-11-14', 'compare_start', '2026-11-01', 'compare_end', '2026-11-07'),
  'candidates', '[]'::jsonb, 'intents', '[]'::jsonb,
  'recommendations', jsonb_build_array(
    jsonb_build_object('fingerprint', pg_temp.hx('indexing_conflict|w'), 'type', 'indexing_conflict', 'priority', 'medium', 'priority_basis', 'b',
      'subject_kind', 'page', 'subject_page', 'https://v.example/widgets?session=abc123', 'subject_page_key_hash', current_setting('test.key'),
      'title', 'Google index status differs', 'explanation', 'e', 'next_action', 'n', 'limitations', '[]'::jsonb,
      'evidence', '{"google_verdict": "NEUTRAL", "asimply_indexability": "indexable"}'::jsonb, 'sources', '["url_inspection", "search_console"]'::jsonb,
      'effort', 'medium', 'validation', 'Inspect the URL again.', 'related', '[{"type": "declining_query", "title": "t", "relation": "same_page"}]'::jsonb),
    jsonb_build_object('fingerprint', pg_temp.hx('internal_link|w'), 'type', 'internal_link', 'priority', 'low', 'priority_basis', 'b',
      'subject_kind', 'page', 'title', 'Link to the page', 'explanation', 'e', 'next_action', 'n', 'limitations', '[]'::jsonb,
      'evidence', '{"suggested_sources": [{"page": "https://v.example/a?token=sekrit", "shared_terms": ["widget"]}]}'::jsonb,
      'sources', '["site_links", "website_audit"]'::jsonb, 'effort', 'low', 'validation', 'Run a new audit.'))));
SELECT is(pg_temp.errcode($$SELECT public.seo_store_insights(current_setting('test.project')::uuid, jsonb_build_object('engine_version', 'seo-v2',
  'candidates', '[]'::jsonb, 'intents', '[]'::jsonb, 'recommendations', jsonb_build_array(jsonb_build_object('fingerprint', pg_temp.hx('x'),
  'type', 'low_ctr', 'priority', 'low', 'priority_basis', 'b', 'subject_kind', 'query', 'title', 't', 'explanation', 'e', 'next_action', 'n',
  'limitations', '[]'::jsonb, 'evidence', '{}'::jsonb, 'sources', '["search_console"]'::jsonb, 'effort', 'enormous'))))$$),
  '23514:new row for relation "seo_recommendations" violates check constraint "seo_recommendations_effort_check"', 'effort is low, medium or high');
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"clerk_v2_v","role":"authenticated"}', true);
SELECT set_config('test.list', public.seo_recommendation_list(current_setting('test.project')::uuid, '{"source":["url_inspection"]}')::text, true);
SELECT is(current_setting('test.list')::jsonb ->> 'total', '1', 'filter by the new url_inspection source');
SELECT is(current_setting('test.list')::jsonb #>> '{items,0,effort}', 'medium', 'effort is returned');
SELECT is(current_setting('test.list')::jsonb #>> '{items,0,validation}', 'Inspect the URL again.', 'the validation method is returned');
SELECT is(current_setting('test.list')::jsonb #> '{items,0,related}', '[{"type": "declining_query", "title": "t", "relation": "same_page"}]'::jsonb, 'related items are returned');
SELECT is(current_setting('test.list')::jsonb #>> '{insights,thresholds,min_query_impressions}', '40', 'the thresholds of the generation are returned');
SELECT ok(public.seo_recommendation_list(current_setting('test.project')::uuid, '{"type":["internal_link"]}')::text NOT LIKE '%sekrit%',
  'URLs inside internal-link evidence are masked');
SELECT is(public.seo_recommendation_list(current_setting('test.project')::uuid, '{"type":["internal_link"]}') #>> '{items,0,evidence,suggested_sources,0,page}',
  'https://v.example/a?token=***', 'suggested source pages are shown masked');
RESET ROLE;

-- Disconnect with deletion and property change remove Google-derived data -----------------------------------------
SET LOCAL ROLE service_role;
SELECT public.seo_select_property(current_setting('test.project')::uuid, 'sc-domain:v.example', 'domain', 'siteOwner');
SELECT is((SELECT count(*)::integer FROM public.gsc_url_inspections WHERE project_id = current_setting('test.project')::uuid), 0,
  'a property change deletes the inspections of the previous property');
SELECT is((SELECT count(*)::integer FROM public.seo_recommendations WHERE project_id = current_setting('test.project')::uuid AND type = 'indexing_conflict'), 0,
  'and the recommendations built on Google data');
SELECT is((SELECT count(*)::integer FROM public.seo_recommendations WHERE project_id = current_setting('test.project')::uuid AND type = 'internal_link'), 1,
  'audit-only recommendations stay');
SELECT is((SELECT count(*)::integer FROM public.seo_settings WHERE project_id = current_setting('test.project')::uuid), 1,
  'the thresholds are project settings and stay');
SELECT public.seo_store_inspection(current_setting('test.project')::uuid, decode(current_setting('test.key'), 'hex'), 'clerk_v2_a',
  '{"page_url": "https://v.example/widgets", "verdict": "PASS"}');
SELECT public.seo_disconnect(current_setting('test.project')::uuid, true);
SELECT is((SELECT count(*)::integer FROM public.gsc_url_inspections WHERE project_id = current_setting('test.project')::uuid), 0,
  'disconnecting with deletion removes inspections');
SELECT is((SELECT count(*)::integer FROM public.gsc_dimension_daily WHERE project_id = current_setting('test.project_b')::uuid), 1,
  'another tenant''s data is untouched');
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
