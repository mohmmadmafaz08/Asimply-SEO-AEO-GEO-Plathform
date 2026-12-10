BEGIN;

SELECT * FROM no_plan();

-- M5: SEO Intelligence. Metric aggregation (CTR from totals, impression-weighted position, unfetched = unavailable),
-- comparisons, keyset pages, masking of Search Console page URLs, conservative page matching, saved keywords under
-- RLS, intent and recommendation storage, OAuth state consumption, synchronization limits, disconnect semantics,
-- encrypted-token confidentiality and tenant isolation.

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

-- Tenants: A (owner clerk_s_a, viewer clerk_s_v), B (owner clerk_s_b) --------------------------------------------
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"clerk_s_a","role":"authenticated"}', true);
SELECT set_config('test.org', public.create_organization('SEO Org', 'Agency')::text, true);
WITH p AS (INSERT INTO public.projects (organization_id, name, domain, normalized_url, verification_method)
  VALUES (current_setting('test.org')::uuid, 'SEO site', 's.example', 'https://s.example/', 'html_meta') RETURNING id)
SELECT set_config('test.project', (SELECT id::text FROM p), true);
SELECT set_config('request.jwt.claims', '{"sub":"clerk_s_b","role":"authenticated"}', true);
SELECT set_config('test.org_b', public.create_organization('Other SEO Org', 'SMB')::text, true);
WITH p AS (INSERT INTO public.projects (organization_id, name, domain, normalized_url, verification_method)
  VALUES (current_setting('test.org_b')::uuid, 'Other site', 'o.example', 'https://o.example/', 'html_meta') RETURNING id)
SELECT set_config('test.project_b', (SELECT id::text FROM p), true);

RESET ROLE;
INSERT INTO public.organization_members (organization_id, user_id, role) VALUES (current_setting('test.org')::uuid, 'clerk_s_v', 'viewer');

-- Data (service role) ----------------------------------------------------------------------------------------------
SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
INSERT INTO public.gsc_connections (project_id, organization_id, status, property_url, property_type, permission_level,
  refresh_token_ciphertext, refresh_token_nonce, key_version, connected_by, property_selected_at)
VALUES (current_setting('test.project')::uuid, current_setting('test.org')::uuid, 'active', 'sc-domain:s.example', 'domain', 'siteOwner',
  '\x0102030405'::bytea, '\x000102030405060708090a0b'::bytea, 1, 'clerk_s_a', now());

-- Current range 2026-11-08..2026-11-14 (7 days), previous 2026-11-01..2026-11-07. Previous: all 7 days fetched.
-- Current: 6 days fetched (11-14 not fetched); 11-13 fetched but Google returned no row (zero clicks and impressions).
INSERT INTO public.gsc_fetched_days (project_id, organization_id, search_type, dimension_set, date, rows)
SELECT current_setting('test.project')::uuid, current_setting('test.org')::uuid, 'web', ds, d::date, 1
FROM generate_series('2026-11-01'::date, '2026-11-13'::date, interval '1 day') AS d,
  unnest(array['date', 'query', 'page', 'query_page']) AS ds;
INSERT INTO public.gsc_daily_totals (project_id, organization_id, search_type, date, clicks, impressions, position)
SELECT current_setting('test.project')::uuid, current_setting('test.org')::uuid, 'web', v.d::date, v.c, v.i, v.p FROM (VALUES
  ('2026-11-01', 10, 100, 2.0), ('2026-11-02', 10, 100, 2.0), ('2026-11-03', 10, 100, 2.0), ('2026-11-04', 10, 100, 2.0),
  ('2026-11-05', 10, 100, 2.0), ('2026-11-06', 10, 100, 2.0), ('2026-11-07', 10, 100, 2.0),
  ('2026-11-08', 4, 100, 2.0), ('2026-11-09', 6, 300, 10.0), ('2026-11-10', 0, 0, NULL), ('2026-11-11', 5, 100, 4.0),
  ('2026-11-12', 5, 100, 4.0)) AS v(d, c, i, p);

-- Queries: "buy widgets" (both periods), "widget guide" (current only), "s example login" (previous only).
INSERT INTO public.gsc_dimension_daily (project_id, organization_id, search_type, dimension, date, key, key2, page_key_hash, clicks, impressions, position)
SELECT current_setting('test.project')::uuid, current_setting('test.org')::uuid, 'web', v.dim, v.d::date, v.k, v.k2, v.pk, v.c, v.i, v.p FROM (VALUES
  ('query', '2026-11-08', 'buy widgets', NULL, NULL::bytea, 3, 100, 2.0),
  ('query', '2026-11-09', 'buy widgets', NULL, NULL, 5, 300, 10.0),
  ('query', '2026-11-02', 'buy widgets', NULL, NULL, 20, 200, 3.0),
  ('query', '2026-11-09', 'widget guide', NULL, NULL, 1, 50, 12.0),
  ('query', '2026-11-03', 's example login', NULL, NULL, 7, 10, 1.0),
  ('page', '2026-11-08', 'https://s.example/widgets?session=abc123', NULL, pg_temp.h('https://s.example/widgets'), 4, 100, 2.0),
  ('page', '2026-11-09', 'https://s.example/blog/guide', NULL, pg_temp.h('https://s.example/blog/guide'), 2, 60, 11.0),
  ('page', '2026-11-09', 'not a url', NULL, NULL, 1, 5, 30.0),
  ('query_page', '2026-11-08', 'buy widgets', 'https://s.example/widgets?session=abc123', pg_temp.h('https://s.example/widgets'), 3, 100, 2.0),
  ('query_page', '2026-11-09', 'buy widgets', 'https://s.example/blog/guide', pg_temp.h('https://s.example/blog/guide'), 1, 40, 14.0)
) AS v(dim, d, k, k2, pk, c, i, p);

-- An audit run with three pages: /widgets (also in Search Console), /blog/guide (also), /about (audit only).
INSERT INTO public.analysis_runs (project_id, organization_id, requested_by, scope, page_limit, status, stage, finished_at, engine_version)
VALUES (current_setting('test.project')::uuid, current_setting('test.org')::uuid, 'clerk_s_a', 'site', 10, 'succeeded', 'completed', now(), 'v2')
RETURNING set_config('test.run', id::text, true);
INSERT INTO public.analysis_pages (run_id, project_id, organization_id, url, normalized_url, url_hash, fetch_status, http_status, title,
  meta_description, word_count, depth, source, indexability)
SELECT current_setting('test.run')::uuid, current_setting('test.project')::uuid, current_setting('test.org')::uuid,
  'https://s.example' || path, 'https://s.example' || path, pg_temp.h('https://s.example' || path), 'fetched', 200, title, 'Desc', 300, 1, 'link', idx
FROM (VALUES ('/widgets', 'Widgets', 'indexable'), ('/blog/guide', 'Guide', 'indexable'), ('/about', 'About us', 'non_indexable')) AS v(path, title, idx);
INSERT INTO public.analysis_findings (run_id, page_id, project_id, organization_id, rule_id, rule_version, category, severity, title,
  description, recommendation, attribution)
SELECT page.run_id, page.id, page.project_id, page.organization_id, 'metadata.description.short', 1, 'metadata', 'medium', 'Short description',
  'The description is short.', 'Write a longer description.', 'website'
FROM public.analysis_pages page WHERE page.run_id = current_setting('test.run')::uuid AND page.title = 'Widgets';

-- Tenant B: one connection and one query row.
INSERT INTO public.gsc_connections (project_id, organization_id, status, connected_by, refresh_token_ciphertext, refresh_token_nonce, key_version)
VALUES (current_setting('test.project_b')::uuid, current_setting('test.org_b')::uuid, 'authorized', 'clerk_s_b', '\x09'::bytea,
  '\x000102030405060708090a0b'::bytea, 1);
INSERT INTO public.gsc_dimension_daily (project_id, organization_id, search_type, dimension, date, key, clicks, impressions, position)
VALUES (current_setting('test.project_b')::uuid, current_setting('test.org_b')::uuid, 'web', 'query', '2026-11-09', 'buy widgets', 99, 999, 1.0);

-- Insights: two recommendations, one candidate, two intents.
SELECT set_config('test.store1', public.seo_store_insights(current_setting('test.project')::uuid, jsonb_build_object(
  'engine_version', 'seo-v1', 'classifier_version', 'intent-v1', 'extractor_version', 'content-v1',
  'audit_run_id', current_setting('test.run'), 'search_console_included', true,
  'period', jsonb_build_object('start', '2026-11-08', 'end', '2026-11-14', 'compare_start', '2026-11-01', 'compare_end', '2026-11-07'),
  'candidates', jsonb_build_array(jsonb_build_object('phrase', 'widget guide', 'page_count', 2,
    'occurrences', '{"title":1,"description":0,"h1":1,"subheading":0}'::jsonb,
    'page_ids', (SELECT jsonb_agg(id) FROM public.analysis_pages WHERE run_id = current_setting('test.run')::uuid AND title IN ('Widgets', 'Guide')),
    'business_terms', jsonb_build_array('widgets'), 'relevance', 'business_match')),
  'intents', jsonb_build_array(
    jsonb_build_object('keyword', 'buy widgets', 'intent', 'transactional', 'signals', '[{"kind":"modifier","value":"buy"}]'::jsonb),
    jsonb_build_object('keyword', 'widget guide', 'intent', 'informational', 'signals', '[{"kind":"modifier","value":"guide"}]'::jsonb)),
  'recommendations', jsonb_build_array(
    jsonb_build_object('fingerprint', pg_temp.hx('low_ctr|buy widgets'), 'type', 'low_ctr', 'priority', 'high', 'priority_basis', 'demand tier high',
      'subject_kind', 'query_page', 'subject_query', 'buy widgets', 'subject_page', 'https://s.example/widgets?session=abc123',
      'subject_page_key_hash', pg_temp.hx('https://s.example/widgets'), 'title', 'Low CTR for "buy widgets"', 'explanation', 'CTR is low.',
      'next_action', 'Review the title.', 'limitations', '["Average position is not a rank"]'::jsonb,
      'evidence', '{"clicks": 8, "landing": "https://s.example/widgets?session=abc123"}'::jsonb, 'sources', '["search_console"]'::jsonb,
      'period_start', '2026-11-08', 'period_end', '2026-11-14'),
    jsonb_build_object('fingerprint', pg_temp.hx('topic_coverage|gadgets'), 'type', 'topic_coverage', 'priority', 'low', 'priority_basis', 'topic',
      'subject_kind', 'topic', 'subject_topic', 'gadgets', 'title', 'Limited coverage of "gadgets"', 'explanation', 'No page mentions it.',
      'next_action', 'Consider a page.', 'limitations', '[]'::jsonb, 'evidence', '{}'::jsonb, 'sources', '["business_context"]'::jsonb))))::text, true);
SELECT set_config('test.rec_id', (SELECT id::text FROM public.seo_recommendations WHERE project_id = current_setting('test.project')::uuid AND type = 'low_ctr'), true);

-- Member reads ----------------------------------------------------------------------------------------------------
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"clerk_s_a","role":"authenticated"}', true);
SELECT set_config('test.perf', public.seo_performance(current_setting('test.project')::uuid, 'web', '2026-11-08', '2026-11-14',
  '2026-11-01', '2026-11-07')::text, true);

SELECT is(current_setting('test.perf')::jsonb #>> '{current,clicks}', '20', 'clicks are summed over fetched days');
SELECT is(current_setting('test.perf')::jsonb #>> '{current,impressions}', '600', 'impressions are summed');
SELECT is((current_setting('test.perf')::jsonb #>> '{current,ctr}')::numeric, round(20::numeric / 600, 6),
  'CTR = total clicks / total impressions (not an average of daily CTRs)');
SELECT is((current_setting('test.perf')::jsonb #>> '{current,position}')::numeric, 6.67,
  'position is impression-weighted: (100*2 + 300*10 + 100*4 + 100*4) / 600 = 6.67 (the unweighted mean of daily positions would be 5.00)');
SELECT is(current_setting('test.perf')::jsonb #>> '{current,days_fetched}', '6', 'six of seven days fetched');
SELECT is(current_setting('test.perf')::jsonb #>> '{previous,clicks}', '70', 'previous period totals');
SELECT is(current_setting('test.perf')::jsonb #>> '{previous,position}', '2.00', 'previous position');
SELECT is((SELECT item FROM jsonb_array_elements(current_setting('test.perf')::jsonb -> 'series') AS item WHERE item ->> 'date' = '2026-11-13'),
  jsonb_build_object('offset', 5, 'date', '2026-11-13', 'fetched', true, 'clicks', 0, 'impressions', 0, 'position', null,
    'previous_date', '2026-11-06', 'previous_fetched', true, 'previous_clicks', 10, 'previous_impressions', 100, 'previous_position', 2.0),
  'a fetched day without data is zero; the comparison day is aligned by offset');
SELECT is((SELECT item ->> 'fetched' || '/' || coalesce(item ->> 'clicks', 'null') FROM jsonb_array_elements(current_setting('test.perf')::jsonb -> 'series') AS item
           WHERE item ->> 'date' = '2026-11-14'), 'false/null', 'a day that was not fetched is unavailable (null), never 0');
SELECT is(public.seo_performance(current_setting('test.project')::uuid, 'web', '2026-12-01', '2026-12-07') #>> '{current,clicks}', NULL,
  'a range without any fetched day has no totals (unavailable, not zero)');
SELECT is(pg_temp.errcode($$SELECT public.seo_performance(current_setting('test.project')::uuid, 'web', '2026-11-08', '2026-11-14', '2026-11-01', '2026-11-03')$$),
  '22023:INVALID_RANGE', 'a comparison range of another length is refused');
SELECT is(pg_temp.errcode($$SELECT public.seo_performance(current_setting('test.project')::uuid, 'web', '2026-11-08', '2026-11-14', '2026-11-08', '2026-11-14')$$),
  '22023:INVALID_RANGE', 'a comparison range that does not end before the range is refused');
SELECT is(pg_temp.errcode($$SELECT public.seo_performance(current_setting('test.project')::uuid, 'discover', '2026-11-08', '2026-11-14')$$),
  '22023:INVALID_FILTER', 'unsupported search types are refused');

-- Query rows
SELECT set_config('test.q', public.seo_rows(current_setting('test.project')::uuid, 'web', 'query', '2026-11-08', '2026-11-14',
  '2026-11-01', '2026-11-07')::text, true);
SELECT is(current_setting('test.q')::jsonb ->> 'total', '2', 'queries observed in the range (the previous-only query is not listed)');
SELECT is((SELECT item FROM jsonb_array_elements(current_setting('test.q')::jsonb -> 'items') AS item WHERE item ->> 'key' = 'buy widgets') -> 'current',
  '{"clicks": 8, "impressions": 400, "ctr": 0.02, "position": 8.00}'::jsonb, 'query metrics: weighted position (100*2 + 300*10) / 400 = 8.00');
SELECT is((SELECT item FROM jsonb_array_elements(current_setting('test.q')::jsonb -> 'items') AS item WHERE item ->> 'key' = 'buy widgets') -> 'previous',
  '{"clicks": 20, "impressions": 200, "ctr": 0.1, "position": 3.0, "observed": true}'::jsonb, 'previous metrics of the same query');
SELECT is((SELECT item -> 'previous' FROM jsonb_array_elements(current_setting('test.q')::jsonb -> 'items') AS item WHERE item ->> 'key' = 'widget guide'),
  '{"clicks": 0, "impressions": 0, "ctr": null, "position": null, "observed": false}'::jsonb,
  'a query absent from a fetched previous period is reported as not observed (zero clicks, no position)');
SELECT is((SELECT item ->> 'intent' FROM jsonb_array_elements(current_setting('test.q')::jsonb -> 'items') AS item WHERE item ->> 'key' = 'buy widgets'),
  'transactional', 'stored inferred intent joined to the query');
SELECT is(current_setting('test.q')::jsonb #>> '{property,clicks}', '20', 'property totals returned beside the rows (rows need not add up to them)');
SELECT is(public.seo_rows(current_setting('test.project')::uuid, 'web', 'query', '2026-11-08', '2026-11-14', '2026-10-25', '2026-10-31')
  #>> '{items,0,previous}', NULL, 'a comparison period that was never fetched gives null previous values, never zero');
SELECT is(pg_temp.walk($$SELECT public.seo_rows(current_setting('test.project')::uuid, 'web', 'query', '2026-11-01', '2026-11-14', NULL, NULL, '{}', 'clicks', %s, %s)$$, 1, 'key'),
  'buy widgets,s example login,widget guide', 'cursor walk by clicks visits every query once');
SELECT is(pg_temp.walk($$SELECT public.seo_rows(current_setting('test.project')::uuid, 'web', 'query', '2026-11-01', '2026-11-14', NULL, NULL, '{}', 'position', %s, %s)$$, 2, 'key'),
  's example login,buy widgets,widget guide', 'position sorts ascending (lower is better)');
SELECT is(public.seo_rows(current_setting('test.project')::uuid, 'web', 'query', '2026-11-08', '2026-11-14', NULL, NULL, '{"intent":["informational"]}') ->> 'total',
  '1', 'intent filter');
SELECT is(pg_temp.errcode($$SELECT public.seo_rows(current_setting('test.project')::uuid, 'web', 'query', '2026-11-08', '2026-11-14', NULL, NULL, '{}', 'clicks',
  (public.seo_rows(current_setting('test.project')::uuid, 'web', 'query', '2026-11-08', '2026-11-14', NULL, NULL, '{}', 'impressions', NULL, 1) ->> 'next_cursor'), 1)$$),
  '22023:INVALID_CURSOR', 'a cursor is bound to its sort');

-- Page rows: masked URLs, matched audit page
SELECT set_config('test.p', public.seo_rows(current_setting('test.project')::uuid, 'web', 'page', '2026-11-08', '2026-11-14')::text, true);
SELECT ok(NOT (current_setting('test.p') LIKE '%abc123%'), 'no raw Search Console page URL (session value) in page rows');
SELECT is((SELECT item ->> 'key' FROM jsonb_array_elements(current_setting('test.p')::jsonb -> 'items') AS item WHERE item #>> '{audit_page,title}' = 'Widgets'),
  'https://s.example/widgets?session=***', 'masked page URL matched to the audited page by its normalized key');
SELECT is((SELECT count(*)::integer FROM jsonb_array_elements(current_setting('test.p')::jsonb -> 'items') AS item WHERE item ->> 'audit_page' IS NULL), 1,
  'a URL that could not be normalized is never matched');

-- Pages: union and filters
SELECT set_config('test.pages', public.seo_pages(current_setting('test.project')::uuid, 'web', '2026-11-08', '2026-11-14', '2026-11-01', '2026-11-07')::text, true);
SELECT is(current_setting('test.pages')::jsonb -> 'by_source', '{"both": 2, "search_console": 1, "audit": 1}'::jsonb,
  'pages in both sources, Search Console only and audit only');
SELECT is((SELECT item ->> 'current' FROM jsonb_array_elements(current_setting('test.pages')::jsonb -> 'items') AS item WHERE item ->> 'source' = 'audit'), NULL,
  'an audit-only page has no search metrics (not zero)');
SELECT is((SELECT (item #>> '{audit,findings}') || '/' || (item ->> 'opportunities') FROM jsonb_array_elements(current_setting('test.pages')::jsonb -> 'items') AS item
           WHERE item #>> '{audit,title}' = 'Widgets'), '1/1', 'audit findings and open opportunities per page');
SELECT is(public.seo_pages(current_setting('test.project')::uuid, 'web', '2026-11-08', '2026-11-14', NULL, NULL, '{"source":"audit"}') ->> 'total', '1', 'source filter');
SELECT is(public.seo_pages(current_setting('test.project')::uuid, 'web', '2026-11-08', '2026-11-14', NULL, NULL, '{"issues":true}') ->> 'total', '1', 'issues filter');
SELECT is(pg_temp.walk($$SELECT public.seo_pages(current_setting('test.project')::uuid, 'web', '2026-11-08', '2026-11-14', NULL, NULL, '{}', 'clicks', %s, %s)$$, 1, 'source'),
  'both,both,search_console,audit', 'cursor walk over pages (clicks, then pages without search data)');

-- Page detail and query detail
SELECT set_config('test.page', public.seo_page(current_setting('test.project')::uuid, 'web', pg_temp.hx('https://s.example/widgets'), '2026-11-08', '2026-11-14')::text, true);
SELECT is(current_setting('test.page')::jsonb #>> '{audit,title}', 'Widgets', 'page detail joins the audited page');
SELECT is(jsonb_array_length(current_setting('test.page')::jsonb #> '{audit,findings}'), 1, 'with its website findings');
SELECT is(current_setting('test.page')::jsonb #>> '{queries,0,query}', 'buy widgets', 'and the queries it appeared for');
SELECT is(current_setting('test.page')::jsonb #>> '{audit,candidates,0,phrase}', 'widget guide', 'and its content candidates');
SELECT set_config('test.query', public.seo_query(current_setting('test.project')::uuid, 'web', pg_temp.hx('buy widgets'), '2026-11-08', '2026-11-14')::text, true);
SELECT is(jsonb_array_length(current_setting('test.query')::jsonb -> 'pages'), 2, 'two landing pages for one query');
SELECT is(current_setting('test.query')::jsonb #>> '{recommendations,0,type}', 'low_ctr', 'open recommendations about the query');
SELECT is(public.seo_query(current_setting('test.project')::uuid, 'web', pg_temp.hx('no such query'), '2026-11-08', '2026-11-14') ->> 'status', 'not_found',
  'unknown query');

-- Candidates, saved keywords
SELECT is(public.seo_candidates(current_setting('test.project')::uuid) #>> '{items,0,observed_in_search_console}', 'true',
  'a candidate that is also an observed query is flagged');
INSERT INTO public.seo_saved_keywords (project_id, organization_id, keyword, source, tags)
VALUES (current_setting('test.project')::uuid, current_setting('test.org')::uuid, 'buy widgets', 'search_console', '{priority}');
SELECT is(public.seo_saved_keywords_list(current_setting('test.project')::uuid, 'web', '2026-11-08', '2026-11-14') #>> '{items,0,current,clicks}', '8',
  'saved keywords carry their observed metrics');
SELECT is(public.seo_rows(current_setting('test.project')::uuid, 'web', 'query', '2026-11-08', '2026-11-14', NULL, NULL, '{"saved":true}') ->> 'total', '1',
  'saved filter on queries');
SELECT is(pg_temp.errcode($$INSERT INTO public.seo_saved_keywords (project_id, organization_id, keyword, source) VALUES
  (current_setting('test.project')::uuid, current_setting('test.org')::uuid, 'Buy  Widgets', 'manual')$$), '23514:new row for relation "seo_saved_keywords" violates check constraint "seo_saved_keywords_keyword_check"',
  'keywords are stored normalized');
UPDATE public.seo_saved_keywords SET tags = '{priority,q4}' WHERE keyword = 'buy widgets';
SELECT is((SELECT tags FROM public.seo_saved_keywords WHERE keyword = 'buy widgets'), '{priority,q4}'::text[], 'editors tag saved keywords');
SELECT is(pg_temp.errcode($$INSERT INTO public.seo_saved_keywords (project_id, organization_id, keyword, source) VALUES
  (current_setting('test.project_b')::uuid, current_setting('test.org_b')::uuid, 'x', 'manual')$$), '42501:new row violates row-level security policy for table "seo_saved_keywords"',
  'a member cannot save keywords into another organization');

SELECT set_config('request.jwt.claims', '{"sub":"clerk_s_v","role":"authenticated"}', true);
SELECT is(pg_temp.errcode($$INSERT INTO public.seo_saved_keywords (project_id, organization_id, keyword, source) VALUES
  (current_setting('test.project')::uuid, current_setting('test.org')::uuid, 'viewer keyword', 'manual')$$), '42501:new row violates row-level security policy for table "seo_saved_keywords"',
  'viewers cannot save keywords');
DELETE FROM public.seo_saved_keywords WHERE keyword = 'buy widgets';
SELECT is((SELECT count(*)::integer FROM public.seo_saved_keywords), 1, 'viewers cannot remove saved keywords (delete matches no row)');
SELECT is(public.seo_status(current_setting('test.project')::uuid) #>> '{connection,status}', 'active', 'viewers read the connection status');

-- Recommendations
SELECT set_config('request.jwt.claims', '{"sub":"clerk_s_a","role":"authenticated"}', true);
SELECT set_config('test.recs', public.seo_recommendation_list(current_setting('test.project')::uuid)::text, true);
SELECT is(current_setting('test.recs')::jsonb ->> 'total', '2', 'open recommendations');
SELECT is(current_setting('test.recs')::jsonb #>> '{items,0,type}', 'low_ctr', 'ordered by priority');
SELECT ok(NOT (current_setting('test.recs') LIKE '%abc123%'), 'neither the subject page nor the evidence exposes a raw URL value');
SELECT is(current_setting('test.recs')::jsonb #>> '{items,0,evidence,landing}', 'https://s.example/widgets?session=***', 'evidence is masked');
SELECT is(current_setting('test.recs')::jsonb #> '{counts,by_priority}', '{"high": 1, "low": 1}'::jsonb, 'priority counts');
SELECT is(public.seo_recommendation(current_setting('test.project')::uuid, current_setting('test.rec_id')::uuid) #>> '{recommendation,subject_page}',
  'https://s.example/widgets?session=***', 'one recommendation, masked');

-- A second generation without the topic recommendation: same id for the kept one, the other is no longer detected.
SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
SELECT public.seo_store_insights(current_setting('test.project')::uuid, jsonb_build_object(
  'engine_version', 'seo-v1', 'classifier_version', 'intent-v1', 'extractor_version', 'content-v1', 'audit_run_id', null,
  'search_console_included', true, 'period', null, 'candidates', '[]'::jsonb, 'intents', '[]'::jsonb,
  'recommendations', jsonb_build_array(jsonb_build_object('fingerprint', pg_temp.hx('low_ctr|buy widgets'), 'type', 'low_ctr', 'priority', 'medium',
    'priority_basis', 'b', 'subject_kind', 'query', 'subject_query', 'buy widgets', 'title', 'Low CTR', 'explanation', 'e', 'next_action', 'n',
    'limitations', '[]'::jsonb, 'evidence', '{}'::jsonb, 'sources', '["search_console"]'::jsonb))));
SELECT is((SELECT id::text || '/' || priority FROM public.seo_recommendations WHERE project_id = current_setting('test.project')::uuid AND type = 'low_ctr'), current_setting('test.rec_id') || '/medium',
  'a recommendation keeps its id across generations (stable fingerprint)');
SELECT is((SELECT status FROM public.seo_recommendations WHERE project_id = current_setting('test.project')::uuid AND type = 'topic_coverage'), 'no_longer_detected', 'missing ones are kept, marked no longer detected');
SELECT is((SELECT count(*)::integer FROM public.seo_content_candidates WHERE project_id = current_setting('test.project')::uuid), 0, 'candidates replaced');
SELECT is((SELECT count(*)::integer FROM public.seo_keyword_intents WHERE project_id = current_setting('test.project')::uuid), 2,
  'intents of earlier generations remain (upserted per keyword)');

-- OAuth states: single use, bound to the user, expiring
INSERT INTO public.gsc_oauth_states (project_id, organization_id, user_id, state_hash, code_verifier, redirect_uri, expires_at)
VALUES (current_setting('test.project')::uuid, current_setting('test.org')::uuid, 'clerk_s_a', pg_temp.h('state-1'), repeat('v', 43),
  'http://localhost:3000/app/integrations/google/callback', now() + interval '10 minutes'),
  (current_setting('test.project')::uuid, current_setting('test.org')::uuid, 'clerk_s_a', pg_temp.h('state-2'), repeat('v', 43),
  'http://localhost:3000/app/integrations/google/callback', now() + interval '10 minutes');
SELECT is(public.seo_consume_oauth_state(pg_temp.h('state-1'), 'clerk_s_b') ->> 'status', 'other_user', 'a state is bound to the user who started it');
SELECT is(public.seo_consume_oauth_state(pg_temp.h('state-1'), 'clerk_s_a') ->> 'status', 'unknown', 'and is deleted even after a wrong-user attempt');
SELECT is(public.seo_consume_oauth_state(pg_temp.h('state-2'), 'clerk_s_a') ->> 'project_id', current_setting('test.project'), 'a valid state is consumed');
SELECT is(public.seo_consume_oauth_state(pg_temp.h('state-2'), 'clerk_s_a') ->> 'status', 'unknown', 'exactly once');
RESET ROLE;
INSERT INTO public.gsc_oauth_states (project_id, organization_id, user_id, state_hash, code_verifier, redirect_uri, created_at, expires_at)
VALUES (current_setting('test.project')::uuid, current_setting('test.org')::uuid, 'clerk_s_a', pg_temp.h('state-3'), repeat('v', 43),
  'http://localhost:3000/cb', now() - interval '20 minutes', now() - interval '10 minutes');
SET LOCAL ROLE service_role;
SELECT is(public.seo_consume_oauth_state(pg_temp.h('state-3'), 'clerk_s_a') ->> 'status', 'expired', 'an expired state is refused');

-- Synchronization runs
SELECT set_config('test.sync', public.seo_create_sync_run(current_setting('test.project')::uuid, 'clerk_s_a', 'manual')::text, true);
SELECT is(current_setting('test.sync')::jsonb ->> 'created', 'true', 'a run is created');
SELECT is(public.seo_create_sync_run(current_setting('test.project')::uuid, 'clerk_s_a', 'manual') ->> 'run_id', current_setting('test.sync')::jsonb ->> 'run_id',
  'while one is active, the same run is returned (idempotent)');
SELECT is(pg_temp.errcode($$SELECT public.seo_create_sync_run(current_setting('test.project_b')::uuid, 'clerk_s_b', 'manual')$$), 'SC001:Search Console is not connected with a selected property',
  'no run without a selected property');
UPDATE public.gsc_sync_runs SET status = 'failed', error_code = 'TEST', finished_at = now() WHERE project_id = current_setting('test.project')::uuid;
INSERT INTO public.gsc_sync_runs (project_id, organization_id, connection_id, trigger, status, requested_by, error_code, finished_at)
SELECT project_id, organization_id, id, 'manual', 'failed', 'clerk_s_a', 'TEST', now() FROM public.gsc_connections, generate_series(1, 11)
WHERE project_id = current_setting('test.project')::uuid;
SELECT is(pg_temp.errcode($$SELECT public.seo_create_sync_run(current_setting('test.project')::uuid, 'clerk_s_a', 'manual')$$),
  'SL001:Search Console synchronization limit reached (12 per project in 24 hours)', 'at most 12 runs per project in 24 hours');

-- Confidentiality: tokens, OAuth states, raw keys --------------------------------------------------------------------
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"clerk_s_a","role":"authenticated"}', true);
SELECT is(pg_temp.errcode('SELECT refresh_token_ciphertext FROM public.gsc_connections'), '42501:permission denied for table gsc_connections',
  'members cannot read the encrypted refresh token');
SELECT is(pg_temp.errcode('SELECT refresh_token_nonce, key_version FROM public.gsc_connections'), '42501:permission denied for table gsc_connections',
  'nor its nonce or key version');
SELECT is(pg_temp.errcode('SELECT count(*) FROM public.gsc_oauth_states'), '42501:permission denied for table gsc_oauth_states', 'nor OAuth states');
SELECT is(pg_temp.errcode('SELECT key, key2 FROM public.gsc_dimension_daily'), '42501:permission denied for table gsc_dimension_daily',
  'nor raw Search Console values');
SELECT is(pg_temp.errcode('SELECT subject_page, evidence FROM public.seo_recommendations'), '42501:permission denied for table seo_recommendations',
  'nor raw recommendation subjects and evidence');
SELECT ok(NOT (public.seo_status(current_setting('test.project')::uuid)::text ~ 'ciphertext|nonce|token'), 'the status RPC carries no token field');
SELECT is(pg_temp.errcode($$SELECT public.seo_store_insights(current_setting('test.project')::uuid, '{}')$$), '42501:permission denied for function seo_store_insights',
  'members cannot execute writers');
SELECT is(pg_temp.errcode($$SELECT public.seo_engine_inputs(current_setting('test.project')::uuid, 'web', '2026-11-08', '2026-11-14', NULL, NULL)$$),
  '42501:permission denied for function seo_engine_inputs', 'nor read raw engine inputs');

-- Tenant isolation ----------------------------------------------------------------------------------------------------
SELECT set_config('request.jwt.claims', '{"sub":"clerk_s_b","role":"authenticated"}', true);
SELECT is(public.seo_status(current_setting('test.project')::uuid) ->> 'status', 'not_found', 'status of another tenant: not found');
SELECT is(public.seo_performance(current_setting('test.project')::uuid, 'web', '2026-11-08', '2026-11-14') ->> 'status', 'not_found', 'performance');
SELECT is(public.seo_rows(current_setting('test.project')::uuid, 'web', 'query', '2026-11-08', '2026-11-14') ->> 'status', 'not_found', 'rows');
SELECT is(public.seo_pages(current_setting('test.project')::uuid, 'web', '2026-11-08', '2026-11-14') ->> 'status', 'not_found', 'pages');
SELECT is(public.seo_page(current_setting('test.project')::uuid, 'web', pg_temp.hx('https://s.example/widgets'), '2026-11-08', '2026-11-14') ->> 'status',
  'not_found', 'page detail');
SELECT is(public.seo_query(current_setting('test.project')::uuid, 'web', pg_temp.hx('buy widgets'), '2026-11-08', '2026-11-14') ->> 'status', 'not_found', 'query detail');
SELECT is(public.seo_candidates(current_setting('test.project')::uuid) ->> 'status', 'not_found', 'candidates');
SELECT is(public.seo_saved_keywords_list(current_setting('test.project')::uuid, 'web', '2026-11-08', '2026-11-14') ->> 'status', 'not_found', 'saved keywords');
SELECT is(public.seo_recommendation_list(current_setting('test.project')::uuid) ->> 'status', 'not_found', 'recommendations');
SELECT is(public.seo_recommendation(current_setting('test.project')::uuid, current_setting('test.rec_id')::uuid) ->> 'status', 'not_found', 'one recommendation');
SELECT is((SELECT count(*)::integer FROM public.gsc_connections WHERE project_id = current_setting('test.project')::uuid), 0, 'no direct read of the connection');
SELECT is((SELECT count(*)::integer FROM public.gsc_dimension_daily WHERE project_id = current_setting('test.project')::uuid), 0, 'nor of its rows');
SELECT is((SELECT count(*)::integer FROM public.seo_saved_keywords WHERE project_id = current_setting('test.project')::uuid), 0, 'nor of its saved keywords');
SELECT is(public.seo_rows(current_setting('test.project_b')::uuid, 'web', 'query', '2026-11-08', '2026-11-14') #>> '{items,0,current,clicks}', '99',
  'tenant B sees only its own rows');

-- Disconnect -----------------------------------------------------------------------------------------------------------
SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
SELECT is(public.seo_disconnect(current_setting('test.project')::uuid, false) ->> 'status', 'disconnected', 'disconnect keeps data when asked to');
SELECT is((SELECT status || '/' || (refresh_token_ciphertext IS NULL)::text FROM public.gsc_connections WHERE project_id = current_setting('test.project')::uuid),
  'disconnected/true', 'the stored authorization is deleted');
SELECT ok((SELECT count(*) FROM public.gsc_dimension_daily WHERE project_id = current_setting('test.project')::uuid) > 0, 'collected rows are retained');
SELECT is(pg_temp.errcode($$SELECT public.seo_create_sync_run(current_setting('test.project')::uuid, 'clerk_s_a', 'manual')$$),
  'SC001:Search Console is not connected with a selected property', 'a disconnected project cannot synchronize');
SELECT is(public.seo_disconnect(current_setting('test.project')::uuid, true) #>> '{data_deleted}', 'true', 'disconnect and delete');
SELECT is((SELECT count(*)::integer FROM public.gsc_dimension_daily WHERE project_id = current_setting('test.project')::uuid)
  + (SELECT count(*)::integer FROM public.gsc_daily_totals WHERE project_id = current_setting('test.project')::uuid)
  + (SELECT count(*)::integer FROM public.gsc_fetched_days WHERE project_id = current_setting('test.project')::uuid)
  + (SELECT count(*)::integer FROM public.seo_recommendations WHERE project_id = current_setting('test.project')::uuid AND 'search_console' = any (sources)), 0,
  'every Search Console observation and recommendation derived from it is deleted');
SELECT is((SELECT count(*)::integer FROM public.gsc_dimension_daily WHERE project_id = current_setting('test.project_b')::uuid), 1, 'other tenants are untouched');

-- Property selection (tenant B: authorized, no property yet, one collected row) ----------------------------------------
SELECT is(public.seo_select_property(current_setting('test.project_b')::uuid, 'sc-domain:b.example', 'domain', 'siteOwner'),
  '{"changed": true, "data_deleted": false}'::jsonb, 'the first selection activates the connection and deletes nothing');
SELECT is((SELECT status || '/' || property_url FROM public.gsc_connections WHERE project_id = current_setting('test.project_b')::uuid),
  'active/sc-domain:b.example', 'the property is stored and the connection is active');
SELECT is(public.seo_select_property(current_setting('test.project_b')::uuid, 'sc-domain:b.example', 'domain', 'siteOwner') ->> 'changed',
  'false', 'selecting the same property again changes nothing');
SELECT is((SELECT count(*)::integer FROM public.gsc_dimension_daily WHERE project_id = current_setting('test.project_b')::uuid), 1,
  'and keeps the collected rows');
SELECT is(public.seo_select_property(current_setting('test.project_b')::uuid, 'https://b.example/', 'url_prefix', 'siteFullUser'),
  '{"changed": true, "data_deleted": true}'::jsonb, 'another property replaces the previous one');
SELECT is((SELECT count(*)::integer FROM public.gsc_dimension_daily WHERE project_id = current_setting('test.project_b')::uuid), 0,
  'data of two properties is never mixed: earlier observations are deleted');
SELECT is(pg_temp.errcode($$SELECT public.seo_select_property(current_setting('test.project')::uuid, 'sc-domain:s.example', 'domain', 'siteOwner')$$),
  'SC002:Search Console is not authorized for this project', 'a disconnected project cannot select a property');
SELECT is(pg_temp.errcode($$SELECT public.seo_select_property(current_setting('test.project_b')::uuid, 'ftp://b.example/', 'url_prefix', 'siteOwner')$$),
  '23514:new row for relation "gsc_connections" violates check constraint "gsc_connections_property_url_check"', 'property URLs are validated');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"clerk_s_b","role":"authenticated"}', true);
SELECT is(pg_temp.errcode($$SELECT public.seo_select_property(current_setting('test.project_b')::uuid, 'sc-domain:b.example', 'domain', 'siteOwner')$$),
  '42501:permission denied for function seo_select_property', 'members cannot select properties directly');

-- Anonymous ------------------------------------------------------------------------------------------------------------
SET LOCAL ROLE anon;
SELECT is(pg_temp.errcode($$SELECT public.seo_status(current_setting('test.project')::uuid)$$), '42501:permission denied for function seo_status',
  'anon cannot execute the reads');
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
