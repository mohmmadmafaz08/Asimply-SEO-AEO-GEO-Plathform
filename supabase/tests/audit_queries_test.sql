BEGIN;

SELECT * FROM no_plan();

-- M4.6: server-side audit read functions. Contracts, filters, exact counts, cursor pagination
-- boundaries, redaction (including nested evidence and search), tenant isolation, anonymous access,
-- and the direct-table baseline that shows redaction is display minimization, not an access boundary.

CREATE FUNCTION pg_temp.h(p_url text) RETURNS bytea LANGUAGE sql AS $$ SELECT sha256(convert_to(p_url, 'UTF8')) $$;
CREATE FUNCTION pg_temp.run(p_project uuid, p_scope text, p_age interval, p_manifest jsonb DEFAULT NULL, p_status text DEFAULT 'succeeded')
RETURNS uuid LANGUAGE sql AS $$
  INSERT INTO public.analysis_runs (project_id, organization_id, requested_by, scope, page_limit, status, stage, finished_at, created_at,
    engine_version, rule_manifest, error_code)
  SELECT p.id, p.organization_id, 'clerk_q_a', p_scope, CASE WHEN p_scope = 'site' THEN 10 ELSE 1 END, p_status,
    CASE p_status WHEN 'succeeded' THEN 'completed' WHEN 'failed' THEN 'failed' ELSE 'fetching' END,
    CASE WHEN p_status IN ('succeeded', 'failed') THEN now() END, now() - p_age, CASE WHEN p_scope = 'site' THEN 'v2' ELSE 'v1' END,
    p_manifest, CASE WHEN p_status = 'failed' THEN 'X' END
  FROM public.projects p WHERE p.id = p_project RETURNING id;
$$;
CREATE FUNCTION pg_temp.page(p_run uuid, p_url text, p_patch jsonb DEFAULT '{}') RETURNS uuid LANGUAGE sql AS $$
  INSERT INTO public.analysis_pages (run_id, project_id, organization_id, url, normalized_url, url_hash, fetch_status, http_status, title,
    word_count, depth, source, signal_status, content_stats, canonical_url, canonical_kind, hreflang)
  SELECT r.id, r.project_id, r.organization_id, p_url, p_url, pg_temp.h(p_url), coalesce(p_patch ->> 'fetch_status', 'fetched'),
    CASE WHEN p_patch ? 'http_status' THEN (p_patch ->> 'http_status')::integer ELSE 200 END, coalesce(p_patch ->> 'title', 'Title'),
    coalesce((p_patch ->> 'word_count')::integer, 300), 1, 'link',
    '{"rendered_head":"collected","source_head":"collected","response_headers":"collected","redirects":"collected","headings":"collected",
      "links":"collected","images":"collected","structured_data":"collected","questions":"collected","entities":"collected","content":"collected"}'::jsonb
      || coalesce(p_patch -> 'signals', '{}'),
    jsonb_build_object('extractor_version', 'html-v3', 'word_count_source', 'html', 'truncated_fields', coalesce(p_patch -> 'truncated', '[]')),
    p_patch ->> 'canonical_url', p_patch ->> 'canonical_kind', p_patch -> 'hreflang'
  FROM public.analysis_runs r WHERE r.id = p_run RETURNING id;
$$;
CREATE FUNCTION pg_temp.finding(p_run uuid, p_page uuid, p_rule text, p_subject text DEFAULT NULL, p_patch jsonb DEFAULT '{}') RETURNS uuid LANGUAGE sql AS $$
  INSERT INTO public.analysis_findings (run_id, page_id, project_id, organization_id, scope, rule_id, rule_version, category, severity,
    title, description, recommendation, evidence, subject, attribution, origin)
  SELECT r.id, p_page, r.project_id, r.organization_id, CASE WHEN p_page IS NULL THEN 'site' ELSE 'page' END, p_rule,
    coalesce((p_patch ->> 'version')::integer, 1), coalesce(p_patch ->> 'category', split_part(p_rule, '.', 1)),
    coalesce(p_patch ->> 'severity', 'medium'), coalesce(p_patch ->> 'title', 'Finding ' || p_rule),
    coalesce(p_patch ->> 'description', 'Description'), 'Recommendation', coalesce(p_patch -> 'evidence', '{}'), p_subject,
    coalesce(p_patch ->> 'attribution', 'website'), coalesce(p_patch ->> 'origin', CASE WHEN p_page IS NULL THEN 'site_rule' ELSE 'page_rule' END)
  FROM public.analysis_runs r WHERE r.id = p_run RETURNING id;
$$;
CREATE FUNCTION pg_temp.affect(p_finding uuid, p_page uuid) RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.analysis_finding_pages (finding_id, page_id, run_id, project_id, organization_id)
  SELECT p_finding, p_page, f.run_id, f.project_id, f.organization_id FROM public.analysis_findings f WHERE f.id = p_finding;
$$;
CREATE FUNCTION pg_temp.check(p_run uuid, p_url text, p_outcome text) RETURNS bigint LANGUAGE sql AS $$
  INSERT INTO public.analysis_url_checks (run_id, project_id, organization_id, url, url_hash, state, outcome, requests, observations, broken_via_redirect)
  SELECT r.id, r.project_id, r.organization_id, p_url, pg_temp.h(p_url), 'done', p_outcome,
    CASE WHEN p_outcome = 'unchecked' THEN 0 ELSE 1 END,
    CASE WHEN p_outcome = 'confirmed_broken' THEN '[{},{}]'::jsonb ELSE '[{}]'::jsonb END,
    CASE WHEN p_outcome = 'confirmed_broken' THEN false END
  FROM public.analysis_runs r WHERE r.id = p_run RETURNING id;
$$;
CREATE FUNCTION pg_temp.link(p_page uuid, p_url text) RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.analysis_page_links (run_id, project_id, organization_id, page_id, to_url, to_url_hash, is_internal)
  SELECT p.run_id, p.project_id, p.organization_id, p.id, p_url, pg_temp.h(p_url), true FROM public.analysis_pages p WHERE p.id = p_page;
$$;
CREATE FUNCTION pg_temp.coverage(p_run uuid, p_coverage jsonb) RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.analysis_run_summaries (run_id, project_id, organization_id, site_rule_coverage, site_findings_omitted)
  SELECT r.id, r.project_id, r.organization_id, p_coverage, 2 FROM public.analysis_runs r WHERE r.id = p_run;
$$;
CREATE FUNCTION pg_temp.ids(p_result jsonb) RETURNS text LANGUAGE sql AS $$
  SELECT string_agg(item ->> 'id', ',' ORDER BY position) FROM jsonb_array_elements(p_result -> 'items') WITH ORDINALITY AS x(item, position);
$$;
CREATE FUNCTION pg_temp.errcode(p_sql text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE p_sql;
  RETURN 'none';
EXCEPTION WHEN others THEN
  RETURN SQLSTATE || ':' || split_part(SQLERRM, ':', 1);
END;
$$;
-- All pages of a paginated list, following next_cursor (proves no row is skipped or repeated).
CREATE FUNCTION pg_temp.walk(p_call text, p_limit integer) RETURNS text LANGUAGE plpgsql AS $$
DECLARE
  cursor_value text;
  page jsonb;
  collected text[] := '{}';
BEGIN
  LOOP
    EXECUTE format(p_call, quote_nullable(cursor_value), p_limit) INTO page;
    collected := collected || array(SELECT item ->> 'id' FROM jsonb_array_elements(page -> 'items') WITH ORDINALITY AS x(item, n) ORDER BY n);
    cursor_value := page ->> 'next_cursor';
    EXIT WHEN cursor_value IS NULL;
  END LOOP;
  RETURN array_to_string(collected, ',');
END;
$$;
GRANT EXECUTE ON FUNCTION pg_temp.ids(jsonb), pg_temp.errcode(text), pg_temp.walk(text, integer) TO authenticated, anon;
-- Helpers created by the migration role are not executable by other roles unless granted (M4.6.1 default privileges).
DO $$
DECLARE fn regprocedure;
BEGIN
  FOR fn IN SELECT p.oid::regprocedure FROM pg_proc p WHERE p.pronamespace = pg_my_temp_schema() LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role, authenticated, anon', fn);
  END LOOP;
END $$;


SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"clerk_q_a","role":"authenticated"}', true);
SELECT set_config('test.org_a', public.create_organization('Query Org A', 'SMB')::text, true);
WITH p AS (INSERT INTO public.projects (organization_id, name, domain, normalized_url, verification_method)
  VALUES (current_setting('test.org_a')::uuid, 'Query site', 'q.example', 'https://q.example/', 'html_meta') RETURNING id)
SELECT set_config('test.project', (SELECT id::text FROM p), true);
SELECT set_config('request.jwt.claims', '{"sub":"clerk_q_b","role":"authenticated"}', true);
SELECT set_config('test.org_b', public.create_organization('Query Org B', 'SMB')::text, true);
WITH p AS (INSERT INTO public.projects (organization_id, name, domain, normalized_url, verification_method)
  VALUES (current_setting('test.org_b')::uuid, 'Other site', 'o.example', 'https://o.example/', 'html_meta') RETURNING id)
SELECT set_config('test.project_b', (SELECT id::text FROM p), true);

SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
SELECT set_config('test.run', pg_temp.run(current_setting('test.project')::uuid, 'site', '1 hour')::text, true);
SELECT set_config('test.run_b', pg_temp.run(current_setting('test.project_b')::uuid, 'site', '1 hour')::text, true);
SELECT set_config('test.p_home', pg_temp.page(current_setting('test.run')::uuid, 'https://q.example/')::text, true);
SELECT set_config('test.p_secret', pg_temp.page(current_setting('test.run')::uuid, 'https://q.example/reset?token=topsecret1&lang=en',
  '{"title":"Reset"}')::text, true);
SELECT set_config('test.p_dead', pg_temp.page(current_setting('test.run')::uuid, 'https://q.example/dead',
  '{"http_status":404,"word_count":10}')::text, true);
SELECT set_config('test.p_failed', pg_temp.page(current_setting('test.run')::uuid, 'https://q.example/failed',
  '{"fetch_status":"failed","http_status":null,"word_count":0}')::text, true);
-- Seven findings with identical severity and title: ties are broken by id only.
SELECT pg_temp.finding(current_setting('test.run')::uuid, current_setting('test.p_home')::uuid, 'metadata.title.short', NULL,
  jsonb_build_object('severity', 'low', 'title', 'Same title')) FROM generate_series(1, 1);
DO $$ BEGIN FOR i IN 1..6 LOOP
  PERFORM pg_temp.finding(current_setting('test.run')::uuid, current_setting('test.p_home')::uuid, 'content.thin', 'tie' || i,
    jsonb_build_object('severity', 'low', 'title', 'Same title'));
END LOOP; END $$;
SELECT set_config('test.f_secret', pg_temp.finding(current_setting('test.run')::uuid, current_setting('test.p_secret')::uuid,
  'canonical.points_elsewhere', NULL, jsonb_build_object('severity', 'low', 'category', 'canonical',
    'description', 'Canonical is https://q.example/x?session_id=abc123 now',
    'evidence', jsonb_build_object('chain', jsonb_build_array(jsonb_build_object('url', 'https://q.example/a?api_key=k9secret')))))::text, true);
SELECT set_config('test.f_dead', pg_temp.finding(current_setting('test.run')::uuid, current_setting('test.p_dead')::uuid,
  'availability.not_found', NULL, '{"severity":"high"}')::text, true);
SELECT pg_temp.finding(current_setting('test.run')::uuid, current_setting('test.p_failed')::uuid, 'availability.fetch_failed', NULL,
  '{"severity":"low","attribution":"provider"}');
SELECT set_config('test.f_site', pg_temp.finding(current_setting('test.run')::uuid, NULL, 'metadata.title.duplicate', 'title:abc',
  '{"severity":"medium","category":"metadata","title":"Pages share the same title"}')::text, true);
SELECT pg_temp.affect(current_setting('test.f_site')::uuid, current_setting(k)::uuid) FROM unnest(array['test.p_home', 'test.p_secret', 'test.p_dead']) k;
SELECT set_config('test.f_intl', pg_temp.finding(current_setting('test.run')::uuid, current_setting('test.p_home')::uuid,
  'international.hreflang_invalid', 'hreflang:invalid', '{"category":"international","origin":"site_rule"}')::text, true);
SELECT set_config('test.check', pg_temp.check(current_setting('test.run')::uuid, 'https://q.example/gone', 'confirmed_broken')::text, true);
SELECT pg_temp.check(current_setting('test.run')::uuid, 'https://q.example/later', 'unchecked');
SELECT set_config('test.check_secret', pg_temp.check(current_setting('test.run')::uuid, 'https://q.example/reset?token=abc123', 'access_restricted')::text, true);
SELECT pg_temp.link(current_setting(k)::uuid, 'https://q.example/gone') FROM unnest(array['test.p_home', 'test.p_secret', 'test.p_dead']) k;
-- Two pages that differ only in a redacted value: their order must not reveal it.
SELECT set_config('test.p_k1', pg_temp.page(current_setting('test.run')::uuid, 'https://q.example/k?token=aaa')::text, true);
SELECT set_config('test.p_k2', pg_temp.page(current_setting('test.run')::uuid, 'https://q.example/k?token=zzz')::text, true);

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"clerk_q_a","role":"authenticated"}', true);

-- Findings contract ------------------------------------------------------------------------------------
SELECT set_config('test.all', public.audit_findings(current_setting('test.project')::uuid, current_setting('test.run')::uuid)::text, true);
SELECT is(current_setting('test.all')::jsonb ->> 'total', '12', 'exact total of all findings, page and site');
SELECT is(current_setting('test.all')::jsonb ->> 'returned', '12', 'returned is counted apart from total');
SELECT is((SELECT count(*)::integer FROM jsonb_array_elements(current_setting('test.all')::jsonb -> 'items') i WHERE i ? 'evidence'), 0,
  'list items never carry evidence');
SELECT is((SELECT count(*)::integer FROM jsonb_array_elements(current_setting('test.all')::jsonb -> 'items') i
           WHERE i ->> 'scope' = 'site' AND i -> 'page' = 'null'::jsonb), 1, 'site findings without a page are listed (previously dropped)');
SELECT ok((SELECT bool_or(i ->> 'category' = 'international') FROM jsonb_array_elements(current_setting('test.all')::jsonb -> 'items') i),
  'all stored categories are returned (previously rejected by the client)');
SELECT is((SELECT string_agg(i ->> 'severity', ',' ORDER BY n) FROM jsonb_array_elements(current_setting('test.all')::jsonb -> 'items')
           WITH ORDINALITY AS x(i, n) WHERE n <= 2), 'high,medium', 'most severe first');
SELECT is(pg_temp.walk(format($$SELECT public.audit_findings(%L::uuid, %L::uuid, '{}', 'severity', %%s, %%s)$$,
  current_setting('test.project'), current_setting('test.run')), 2), pg_temp.ids(current_setting('test.all')::jsonb),
  'pages of 2 visit every finding once, in order, across duplicate sort values');
SELECT is(pg_temp.walk(format($$SELECT public.audit_findings(%L::uuid, %L::uuid, '{}', 'title', %%s, %%s)$$,
  current_setting('test.project'), current_setting('test.run')), 5),
  pg_temp.ids(public.audit_findings(current_setting('test.project')::uuid, current_setting('test.run')::uuid, '{}', 'title', NULL, 100)),
  'title sort pages identically');
SELECT is((public.audit_findings(current_setting('test.project')::uuid, current_setting('test.run')::uuid, '{}', 'severity', NULL, 12)
  ->> 'has_more'), 'false', 'a page exactly as large as the result has no next page');
SELECT is((public.audit_findings(current_setting('test.project')::uuid, current_setting('test.run')::uuid, '{"severity":["critical"]}')
  -> 'items'), '[]'::jsonb, 'an empty result');
SELECT is(pg_temp.errcode(format($$SELECT public.audit_findings(%L::uuid, %L::uuid, '{}', 'severity', NULL, 101)$$,
  current_setting('test.project'), current_setting('test.run'))), '22023:INVALID_LIMIT', 'at most 100 per page');
SELECT is(pg_temp.errcode(format($$SELECT public.audit_findings(%L::uuid, %L::uuid, '{}', 'severity', NULL, 0)$$,
  current_setting('test.project'), current_setting('test.run'))), '22023:INVALID_LIMIT', 'at least 1 per page');
SELECT is((public.audit_findings(current_setting('test.project')::uuid, current_setting('test.run')::uuid) ->> 'limit'), '25', 'default 25');
SELECT is(pg_temp.errcode(format($$SELECT public.audit_findings(%L::uuid, %L::uuid, '{}', 'newest')$$,
  current_setting('test.project'), current_setting('test.run'))), '22023:INVALID_SORT', 'unknown sorts are rejected');

-- Cursors ---------------------------------------------------------------------------------------------
SELECT set_config('test.cursor', public.audit_findings(current_setting('test.project')::uuid, current_setting('test.run')::uuid,
  '{}', 'severity', NULL, 2) ->> 'next_cursor', true);
SELECT ok(convert_from(decode(translate(current_setting('test.cursor'), '-_', '+/') || repeat('=', (4 - length(current_setting('test.cursor')) % 4) % 4), 'base64'), 'UTF8')
  !~ 'http|q\.example|topsecret', 'a cursor carries no URL or other sensitive value');
SELECT ok(length(current_setting('test.cursor')) <= 400, 'cursors are short');
SELECT is(pg_temp.errcode(format($$SELECT public.audit_findings(%L::uuid, %L::uuid, '{"severity":["low"]}', 'severity', %L, 2)$$,
  current_setting('test.project'), current_setting('test.run'), current_setting('test.cursor'))), '22023:INVALID_CURSOR',
  'a cursor is bound to its filters');
SELECT is(pg_temp.errcode(format($$SELECT public.audit_findings(%L::uuid, %L::uuid, '{}', 'title', %L, 2)$$,
  current_setting('test.project'), current_setting('test.run'), current_setting('test.cursor'))), '22023:INVALID_CURSOR',
  'and to its sort');
SELECT is(pg_temp.errcode(format($$SELECT public.audit_pages(%L::uuid, %L::uuid, '{}', 'url', %L, 2)$$,
  current_setting('test.project'), current_setting('test.run'), current_setting('test.cursor'))), '22023:INVALID_CURSOR',
  'and to its query type');
SELECT is(pg_temp.errcode(format($$SELECT public.audit_findings(%L::uuid, %L::uuid, '{}', 'severity', 'not a cursor!', 2)$$,
  current_setting('test.project'), current_setting('test.run'))), '22023:INVALID_CURSOR', 'malformed cursors are rejected');
SELECT is(pg_temp.errcode(format($$SELECT public.audit_findings(%L::uuid, %L::uuid, '{}', 'severity', %L, 2)$$,
  current_setting('test.project'), current_setting('test.run'), repeat('A', 500))), '22023:INVALID_CURSOR', 'overlong cursors are rejected');
SELECT is(pg_temp.errcode(format($$SELECT public.audit_findings(%L::uuid, %L::uuid, '{}', 'severity', %L, 2)$$,
  current_setting('test.project'), current_setting('test.run'),
  audit_internal.cursor_encode('findings', audit_internal.binding(array['findings', current_setting('test.project'), current_setting('test.run'),
    (audit_internal.finding_query('{}')).normalized, 'severity']), gen_random_uuid()::text))), '22023:INVALID_CURSOR',
  'a well-formed cursor naming a row outside the result is rejected');

-- Filters, search, facets --------------------------------------------------------------------------------
SELECT is((public.audit_findings(current_setting('test.project')::uuid, current_setting('test.run')::uuid,
  '{"severity":["low"],"attribution":["website"],"origin":"page_rule"}') ->> 'total'), '8', 'combined filters');
SELECT is((public.audit_finding_facets(current_setting('test.project')::uuid, current_setting('test.run')::uuid,
  '{"severity":["low"],"attribution":["website"],"origin":"page_rule"}') ->> 'total'), '8', 'facets count the same rows as the list');
SELECT is((public.audit_finding_facets(current_setting('test.project')::uuid, current_setting('test.run')::uuid) -> 'by_attribution'),
  '{"website": 11, "provider": 1}'::jsonb, 'website findings and analysis limitations are counted apart');
SELECT is((SELECT array_agg(DISTINCT (SELECT sum(value::integer)::numeric FROM jsonb_each_text(f -> dimension)))
           FROM public.audit_finding_facets(current_setting('test.project')::uuid, current_setting('test.run')::uuid) AS f,
                unnest(array['by_severity', 'by_category', 'by_attribution', 'by_origin', 'by_rule']) AS dimension),
  array[12::numeric], 'every facet dimension sums to the total');
SELECT is((SELECT jsonb_build_object('total', f -> 'total', 'severity', f -> 'by_severity', 'rule', f -> 'by_rule')
           FROM public.audit_finding_facets(current_setting('test.project')::uuid, current_setting('test.run')::uuid,
             '{"severity":["critical"]}') AS f), '{"total": 0, "severity": {"low": 9, "high": 1, "medium": 2}, "rule": {}}'::jsonb,
  'facets of an empty result: other dimensions empty; severity counted without its own filter (M4.7: disjunctive facets)');
SELECT is((SELECT jsonb_build_object('total', o -> 'counts' -> 'findings_total', 'website', o -> 'counts' -> 'website_findings',
             'severity', o -> 'counts' -> 'by_severity')
           FROM public.audit_run_overview(current_setting('test.project')::uuid, current_setting('test.run')::uuid) AS o),
  '{"total": 12, "website": 11, "severity": {"low": 8, "high": 1, "medium": 2}}'::jsonb,
  'overview counts: severity breakdown counts website findings only');
SELECT is((public.audit_findings(current_setting('test.project')::uuid, current_setting('test.run')::uuid,
  jsonb_build_object('affects_page_id', current_setting('test.p_dead'))) ->> 'total'), '1', 'site findings listing a page');
SELECT is((public.audit_findings(current_setting('test.project')::uuid, current_setting('test.run')::uuid,
  jsonb_build_object('page_id', current_setting('test.p_home'), 'rule', jsonb_build_array('content.thin'))) ->> 'total'), '6',
  'a page''s own findings by rule');
SELECT is((public.audit_findings(current_setting('test.project')::uuid, current_setting('test.run')::uuid, '{"q":"reset?token"}') ->> 'total'),
  '2', 'search matches affected page URLs (the page finding and the site finding listing the page)');
SELECT is((public.audit_findings(current_setting('test.project')::uuid, current_setting('test.run')::uuid, '{"q":"topsecret1"}') ->> 'total'),
  '0', 'search cannot probe redacted values');
SELECT is((public.audit_findings(current_setting('test.project')::uuid, current_setting('test.run')::uuid, '{"q":"%"}') ->> 'total'),
  '0', 'LIKE wildcards in the search are literal');
SELECT is(pg_temp.errcode(format($$SELECT public.audit_findings(%L::uuid, %L::uuid, '{"owner":"x"}')$$,
  current_setting('test.project'), current_setting('test.run'))), '22023:INVALID_FILTER', 'unknown filters are rejected');
SELECT is(pg_temp.errcode(format($$SELECT public.audit_findings(%L::uuid, %L::uuid, '{"severity":["urgent"]}')$$,
  current_setting('test.project'), current_setting('test.run'))), '22023:INVALID_FILTER', 'unknown values are rejected');
SELECT is(pg_temp.errcode(format($$SELECT public.audit_findings(%L::uuid, %L::uuid, %L)$$, current_setting('test.project'),
  current_setting('test.run'), jsonb_build_object('q', repeat('x', 201)))), '22023:INVALID_FILTER', 'search text is bounded');

-- Redaction ------------------------------------------------------------------------------------------------
SELECT ok(public.audit_findings(current_setting('test.project')::uuid, current_setting('test.run')::uuid)::text !~ 'topsecret1|abc123',
  'list responses redact page URLs and descriptions');
SELECT is((public.audit_finding(current_setting('test.project')::uuid, current_setting('test.run')::uuid, current_setting('test.f_secret')::uuid)
  -> 'finding' -> 'evidence' -> 'chain' -> 0 ->> 'url'), 'https://q.example/a?api_key=***', 'nested evidence is masked');
SELECT ok(public.audit_page(current_setting('test.project')::uuid, current_setting('test.run')::uuid, current_setting('test.p_secret')::uuid)::text
  !~ 'topsecret1|lang=en', 'page detail is masked (every query value)');
SELECT is((SELECT string_agg(i ->> 'id', ',' ORDER BY n) FROM jsonb_array_elements(public.audit_pages(current_setting('test.project')::uuid,
  current_setting('test.run')::uuid, '{"q":"/k?"}', 'url') -> 'items') WITH ORDINALITY AS x(i, n)),
  (SELECT string_agg(id::text, ',' ORDER BY id) FROM unnest(array[current_setting('test.p_k1')::uuid, current_setting('test.p_k2')::uuid]) AS id),
  'URL sort uses the redacted form: pages differing only in a secret are ordered by id, not by the secret');
SELECT is((public.audit_pages(current_setting('test.project')::uuid, current_setting('test.run')::uuid, '{"q":"token=aaa"}') ->> 'total'), '0',
  'page search cannot probe a redacted value');
-- M4.6.1: the stored originals are not readable by members either (before: readable directly, documented baseline).
SELECT is(pg_temp.errcode(format('SELECT url FROM public.analysis_pages WHERE id = %L', current_setting('test.p_secret'))),
  '42501:permission denied for table analysis_pages', 'a member cannot read the stored URL');
SELECT is(pg_temp.errcode('SELECT * FROM public.analysis_pages'), '42501:permission denied for table analysis_pages', 'nor select every column');
SELECT is(pg_temp.errcode('SELECT id FROM public.analysis_pages WHERE url LIKE ''%topsecret%'''), '42501:permission denied for table analysis_pages',
  'nor filter on the original (no inference by filtering)');
SELECT is(pg_temp.errcode('SELECT id FROM public.analysis_pages ORDER BY final_url'), '42501:permission denied for table analysis_pages',
  'nor sort by it (no inference by ordering)');
SELECT is(pg_temp.errcode('SELECT evidence FROM public.analysis_findings'), '42501:permission denied for table analysis_findings',
  'nor the original evidence');
SELECT is(pg_temp.errcode('SELECT r.id FROM public.analysis_runs r WHERE EXISTS (SELECT 1 FROM public.analysis_pages p WHERE p.run_id = r.id AND p.url ~ ''token'')'),
  '42501:permission denied for table analysis_pages', 'nor reach it through a related table');
SELECT is((SELECT url_display FROM public.analysis_pages WHERE id = current_setting('test.p_secret')::uuid),
  'https://q.example/reset?token=***&lang=***', 'the masked column is what a member can read');

-- Pages, link targets, history, overview -------------------------------------------------------------------
SELECT is((public.audit_pages(current_setting('test.project')::uuid, current_setting('test.run')::uuid) ->> 'total'), '6', 'pages total');
SELECT is((SELECT string_agg(i ->> 'findings', ',' ORDER BY n) FROM jsonb_array_elements(public.audit_pages(current_setting('test.project')::uuid,
  current_setting('test.run')::uuid, '{}', 'findings') -> 'items') WITH ORDINALITY AS x(i, n)), '8,1,1,0,0,0', 'computed findings-per-page sort');
SELECT is(pg_temp.walk(format($$SELECT public.audit_pages(%L::uuid, %L::uuid, '{}', 'findings', %%s, %%s)$$,
  current_setting('test.project'), current_setting('test.run')), 1),
  pg_temp.ids(public.audit_pages(current_setting('test.project')::uuid, current_setting('test.run')::uuid, '{}', 'findings')),
  'pages of 1 over the computed sort, including equal counts');
SELECT is((public.audit_pages(current_setting('test.project')::uuid, current_setting('test.run')::uuid, '{"status_class":["failed","4xx"]}') ->> 'total'),
  '2', 'status class filter');
SELECT is((public.audit_finding_pages(current_setting('test.project')::uuid, current_setting('test.run')::uuid, current_setting('test.f_site')::uuid) ->> 'total'),
  '3', 'affected pages of a site finding');
SELECT is((SELECT array_length(string_to_array(pg_temp.walk(format($$SELECT public.audit_finding_pages(%L::uuid, %L::uuid, %L::uuid, '{}', %%s, %%s)$$,
  current_setting('test.project'), current_setting('test.run'), current_setting('test.f_site')), 2), ','), 1)), 3, 'affected pages paginate');
SELECT is((SELECT (i ->> 'referring_pages') || ':' || (i ->> 'outcome') FROM jsonb_array_elements(public.audit_link_targets(
  current_setting('test.project')::uuid, current_setting('test.run')::uuid, '{"outcome":["confirmed_broken"]}') -> 'items') i), '3:confirmed_broken',
  'link targets with referring page counts');
SELECT is((public.audit_link_referrers(current_setting('test.project')::uuid, current_setting('test.run')::uuid, current_setting('test.check')::bigint,
  NULL, 2) ->> 'has_more'), 'true', 'referring pages paginate');
-- M4.7e: one link target by id (the Links tab's target panel, deep-linkable).
SELECT is((SELECT (t ->> 'outcome') || ':' || (t ->> 'referring_pages') || ':' || (t ->> 'url') FROM (SELECT public.audit_link_target(
  current_setting('test.project')::uuid, current_setting('test.run')::uuid, current_setting('test.check')::bigint) -> 'target' AS t) x),
  'confirmed_broken:3:https://q.example/gone', 'one target: outcome, referring pages, display URL');
SELECT is((SELECT string_agg(k, ',' ORDER BY k) FROM jsonb_object_keys(public.audit_link_target(current_setting('test.project')::uuid,
  current_setting('test.run')::uuid, current_setting('test.check')::bigint) -> 'target') k),
  'broken_via_redirect,error_code,final_url,http_status,id,observations,outcome,referring_pages,requests,state,url',
  'exactly the list projection (no original URL, no hash)');
SELECT is(public.audit_link_target(current_setting('test.project')::uuid, current_setting('test.run')::uuid,
  current_setting('test.check_secret')::bigint) -> 'target' ->> 'url', 'https://q.example/reset?token=***', 'the target URL is the masked display value');
SELECT is(public.audit_link_target(current_setting('test.project')::uuid, current_setting('test.run')::uuid, 9223372036854775807) ->> 'status',
  'not_found', 'an unknown target id');
SELECT is(public.audit_link_target(current_setting('test.project')::uuid, gen_random_uuid(), current_setting('test.check')::bigint) ->> 'status',
  'not_found', 'a target is read only within its run');
-- M4.8 Part A: 'requested' counts targets with at least one request attempt (the unchecked target has none).
SELECT is((SELECT jsonb_build_object('checked', o -> 'link_targets' -> 'checked', 'unchecked', o -> 'link_targets' -> 'unchecked',
  'requested', o -> 'link_targets' -> 'requested',
  'page', o -> 'counts' -> 'page_findings', 'site', o -> 'counts' -> 'site_findings', 'limitations', o -> 'counts' -> 'limitations', 'snapshot', o -> 'snapshot')
  FROM public.audit_run_overview(current_setting('test.project')::uuid, current_setting('test.run')::uuid) o),
  '{"checked": 2, "unchecked": 1, "requested": 2, "page": 10, "site": 2, "limitations": 1, "snapshot": "final"}'::jsonb,
  'overview: checked vs unchecked vs requested targets, page vs site findings, limitations, final snapshot');
SELECT is((public.audit_history(current_setting('test.project')::uuid) ->> 'total'), '1', 'history');

-- Tenant isolation and anonymous access ---------------------------------------------------------------------
SELECT set_config('request.jwt.claims', '{"sub":"clerk_q_b","role":"authenticated"}', true);
SELECT is(public.audit_findings(current_setting('test.project')::uuid, current_setting('test.run')::uuid) ->> 'status', 'not_found', 'B: findings');
SELECT is(public.audit_findings(current_setting('test.project_b')::uuid, current_setting('test.run')::uuid) ->> 'status', 'not_found',
  'B: A''s run under B''s project');
SELECT is(public.audit_findings(current_setting('test.project')::uuid, current_setting('test.run_b')::uuid) ->> 'status', 'not_found',
  'B: own run under A''s project id');
SELECT is(public.audit_findings(current_setting('test.project')::uuid, current_setting('test.run')::uuid, '{}', 'severity',
  current_setting('test.cursor'), 2) ->> 'status', 'not_found', 'B: A''s cursor reveals nothing');
SELECT is(public.audit_finding(current_setting('test.project')::uuid, current_setting('test.run')::uuid, current_setting('test.f_secret')::uuid) ->> 'status',
  'not_found', 'B: finding detail');
SELECT is(public.audit_page(current_setting('test.project')::uuid, current_setting('test.run')::uuid, current_setting('test.p_secret')::uuid) ->> 'status',
  'not_found', 'B: page detail');
SELECT is(public.audit_pages(current_setting('test.project')::uuid, current_setting('test.run')::uuid) ->> 'status', 'not_found', 'B: pages');
SELECT is(public.audit_finding_facets(current_setting('test.project')::uuid, current_setting('test.run')::uuid) ->> 'status', 'not_found', 'B: facets');
SELECT is(public.audit_finding_pages(current_setting('test.project')::uuid, current_setting('test.run')::uuid, current_setting('test.f_site')::uuid) ->> 'status',
  'not_found', 'B: affected pages');
SELECT is(public.audit_link_targets(current_setting('test.project')::uuid, current_setting('test.run')::uuid) ->> 'status', 'not_found', 'B: link targets');
SELECT is(public.audit_link_referrers(current_setting('test.project')::uuid, current_setting('test.run')::uuid, current_setting('test.check')::bigint) ->> 'status',
  'not_found', 'B: referrers');
SELECT is(public.audit_link_target(current_setting('test.project')::uuid, current_setting('test.run')::uuid, current_setting('test.check')::bigint) ->> 'status',
  'not_found', 'B: one link target');
SELECT is(public.audit_run_overview(current_setting('test.project')::uuid, current_setting('test.run')::uuid) ->> 'status', 'not_found', 'B: overview');
SELECT is(public.audit_history(current_setting('test.project')::uuid) ->> 'status', 'not_found', 'B: history');
SELECT is(public.audit_compare(current_setting('test.project')::uuid, current_setting('test.run')::uuid, current_setting('test.run')::uuid) ->> 'status',
  'not_found', 'B: comparison');
SELECT is(public.audit_compare(current_setting('test.project_b')::uuid, current_setting('test.run_b')::uuid, current_setting('test.run')::uuid) ->> 'status',
  'not_found', 'B: own run compared with A''s');
SELECT is((SELECT count(*)::integer FROM public.analysis_pages WHERE run_id = current_setting('test.run')::uuid), 0, 'B: no direct read either');
SELECT is((SELECT (SELECT count(*) FROM public.analysis_runs WHERE id = current_setting('test.run')::uuid)
  + (SELECT count(*) FROM public.analysis_findings WHERE run_id = current_setting('test.run')::uuid)
  + (SELECT count(*) FROM public.analysis_finding_pages WHERE run_id = current_setting('test.run')::uuid)
  + (SELECT count(*) FROM public.analysis_url_checks WHERE run_id = current_setting('test.run')::uuid)
  + (SELECT count(*) FROM public.analysis_page_links WHERE run_id = current_setting('test.run')::uuid)
  + (SELECT count(*) FROM public.analysis_run_summaries WHERE run_id = current_setting('test.run')::uuid))::integer, 0,
  'B: no direct read of A''s run, findings, affected pages, link checks, links or summary');
SELECT is(pg_temp.errcode('UPDATE public.analysis_findings SET title = ''x'''), '42501:permission denied for table analysis_findings',
  'browser roles cannot write findings directly');
SELECT is(pg_temp.errcode('DELETE FROM audit_internal.rule_evidence'), '42501:permission denied for table rule_evidence',
  'nor the reassessment reference data');
SELECT is(pg_temp.errcode('SELECT public.record_rule_manifest(gen_random_uuid(), ''{}'')'), '42501:permission denied for function record_rule_manifest',
  'browser roles cannot record manifests');
SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claims', '{"role":"anon"}', true);
SELECT is(pg_temp.errcode(format($$SELECT public.audit_findings(%L::uuid, %L::uuid)$$, current_setting('test.project'), current_setting('test.run'))),
  '42501:permission denied for function audit_findings', 'anonymous callers cannot execute audit functions');
SELECT is(pg_temp.errcode(format('SELECT public.audit_link_target(%L::uuid, %L::uuid, %s)', current_setting('test.project'), current_setting('test.run'),
  current_setting('test.check'))), '42501:permission denied for function audit_link_target', 'nor read one link target');
SELECT is(pg_temp.errcode('SELECT audit_internal.page_limit(25)'), '42501:permission denied for schema audit_internal',
  'nor the internal helpers');
RESET ROLE;
SELECT is((SELECT count(*)::integer FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           WHERE n.nspname IN ('public', 'audit_internal') AND (p.proname LIKE 'audit\_%' OR n.nspname = 'audit_internal')
             AND (has_function_privilege('anon', p.oid, 'execute') OR has_function_privilege('public', p.oid, 'execute'))), 0,
  'no audit function is executable by anon or PUBLIC');
SELECT is((SELECT count(*)::integer FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           WHERE (n.nspname = 'audit_internal' OR p.proname LIKE 'audit\_%') AND p.prosecdef), 0, 'no audit function bypasses RLS (security definer)');
SELECT is((SELECT count(*)::integer FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           WHERE n.nspname = 'public' AND p.proname LIKE 'audit\_%'
             AND NOT ('plan_cache_mode=force_custom_plan' = ANY (coalesce(p.proconfig, '{}')))), 0,
  'every audit RPC plans per call (a cached generic plan cannot see the run size: measured 22 -> 123 ms)');

SELECT * FROM finish();
ROLLBACK;
