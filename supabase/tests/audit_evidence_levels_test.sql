BEGIN;

SELECT * FROM no_plan();

-- M4.7 corrections: server-side evidence levels (derivation, filter across the whole result set, cursors, facets),
-- disjunctive facet counts, allowlisted structured-data types and bounded hreflang projections. Tenant isolation and
-- anonymous access for the changed reads.

CREATE FUNCTION pg_temp.h(p_url text) RETURNS bytea LANGUAGE sql AS $$ SELECT sha256(convert_to(p_url, 'UTF8')) $$;
CREATE FUNCTION pg_temp.page(p_run uuid, p_path text, p_patch jsonb DEFAULT '{}') RETURNS uuid LANGUAGE sql AS $$
  INSERT INTO public.analysis_pages (run_id, project_id, organization_id, url, normalized_url, url_hash, fetch_status, http_status, title,
    word_count, depth, source, hreflang, structured_data_types, content_stats)
  SELECT r.id, r.project_id, r.organization_id, 'https://e.example' || p_path, 'https://e.example' || p_path, pg_temp.h('https://e.example' || p_path),
    'fetched', 200, 'Title ' || p_path, 300, 1, 'link', p_patch -> 'hreflang',
    CASE WHEN p_patch ? 'types' THEN array(SELECT jsonb_array_elements_text(p_patch -> 'types')) END,
    coalesce(p_patch -> 'stats', '{}')
  FROM public.analysis_runs r WHERE r.id = p_run RETURNING id;
$$;
CREATE FUNCTION pg_temp.finding(p_run uuid, p_page uuid, p_rule text, p_title text, p_patch jsonb DEFAULT '{}') RETURNS uuid LANGUAGE sql AS $$
  INSERT INTO public.analysis_findings (run_id, page_id, project_id, organization_id, scope, rule_id, rule_version, category, severity,
    title, description, recommendation, evidence, attribution, origin, subject)
  SELECT r.id, p_page, r.project_id, r.organization_id, CASE WHEN p_page IS NULL THEN 'site' ELSE 'page' END, p_rule, 1,
    coalesce(p_patch ->> 'category', split_part(p_rule, '.', 1)), coalesce(p_patch ->> 'severity', 'medium'), p_title, 'D', 'R',
    coalesce(p_patch -> 'evidence', '{}'), coalesce(p_patch ->> 'attribution', 'website'),
    CASE WHEN p_page IS NULL THEN 'site_rule' ELSE 'page_rule' END, p_title
  FROM public.analysis_runs r WHERE r.id = p_run RETURNING id;
$$;
CREATE FUNCTION pg_temp.errcode(p_sql text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE p_sql;
  RETURN 'none';
EXCEPTION WHEN others THEN
  RETURN SQLSTATE || ':' || split_part(SQLERRM, ':', 1);
END;
$$;
CREATE FUNCTION pg_temp.walk(p_call text, p_limit integer) RETURNS text LANGUAGE plpgsql AS $$
DECLARE
  cursor_value text;
  page jsonb;
  collected text[] := '{}';
BEGIN
  LOOP
    EXECUTE format(p_call, quote_nullable(cursor_value), p_limit) INTO page;
    collected := collected || array(SELECT item ->> 'title' FROM jsonb_array_elements(page -> 'items') WITH ORDINALITY AS x(item, n) ORDER BY n);
    cursor_value := page ->> 'next_cursor';
    EXIT WHEN cursor_value IS NULL;
  END LOOP;
  RETURN array_to_string(collected, ',');
END;
$$;
CREATE FUNCTION pg_temp.levels(p_result jsonb) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_object_agg(item ->> 'title', item ->> 'evidence_level') FROM jsonb_array_elements(p_result -> 'items') AS item;
$$;
DO $$
DECLARE fn regprocedure;
BEGIN
  FOR fn IN SELECT p.oid::regprocedure FROM pg_proc p WHERE p.pronamespace = pg_my_temp_schema() LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role, authenticated, anon', fn);
  END LOOP;
END $$;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"clerk_e_a","role":"authenticated"}', true);
SELECT set_config('test.org', public.create_organization('Evidence Org', 'SMB')::text, true);
WITH p AS (INSERT INTO public.projects (organization_id, name, domain, normalized_url, verification_method)
  VALUES (current_setting('test.org')::uuid, 'Evidence site', 'e.example', 'https://e.example/', 'html_meta') RETURNING id)
SELECT set_config('test.project', (SELECT id::text FROM p), true);
SELECT set_config('request.jwt.claims', '{"sub":"clerk_e_b","role":"authenticated"}', true);
SELECT public.create_organization('Evidence Other Org', 'SMB');

SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
WITH r AS (INSERT INTO public.analysis_runs (project_id, organization_id, requested_by, scope, page_limit, status, stage, finished_at, engine_version)
  SELECT p.id, p.organization_id, 'clerk_e_a', 'site', 10, 'succeeded', 'completed', now(), 'v2' FROM public.projects p
  WHERE p.id = current_setting('test.project')::uuid RETURNING id)
SELECT set_config('test.run', (SELECT id::text FROM r), true);
SELECT set_config('test.p_home', pg_temp.page(current_setting('test.run')::uuid, '/', jsonb_build_object(
  'hreflang', (SELECT jsonb_agg(jsonb_build_object('hreflang', CASE WHEN i = 1 THEN 'EN-gb' WHEN i = 2 THEN 'en-a' WHEN i = 3 THEN 'de-at-x1-x2-x3' ELSE 'fr' END,
    'href', 'https://e.example/' || CASE WHEN i = 4 THEN repeat('p/', 400) ELSE 'l' || i || '?session=s' || i END)) FROM generate_series(1, 60) AS i),
  'types', '["Organization","https://schema.org/Product","Product","LocalBusiness","organization","MyInternalWidget","","Event"]'::jsonb,
  'stats', '{"hreflang_invalid": 3, "truncated_fields": ["hreflang"]}'::jsonb))::text, true);
-- Findings: website (levels by rule and evidence), limitations, an unknown rule.
SELECT pg_temp.finding(current_setting('test.run')::uuid, NULL, rule, title, patch) FROM (VALUES
  ('links.internal.broken', 'broken two', '{"severity":"high","evidence":{"observations":2,"http_status":404}}'::jsonb),
  ('links.internal.broken', 'broken one', '{"severity":"high","evidence":{"observations":1}}'),
  ('links.internal.broken', 'broken none', '{"severity":"high","evidence":{}}'),
  ('links.internal.broken', 'broken text', '{"severity":"high","evidence":{"observations":"2"}}'),
  ('links.internal.redirects_to_broken', 'via redirect two', '{"severity":"high","evidence":{"observations":2}}'),
  ('canonical.points_to_non_200', 'canonical one', '{"severity":"medium","category":"canonical","evidence":{"observations":1}}'),
  ('canonical.points_to_non_200', 'canonical two', '{"severity":"medium","category":"canonical","evidence":{"observations":2}}'),
  ('international.hreflang_target_unavailable', 'hreflang nested', '{"severity":"low","category":"international","evidence":{"target":{"observations":2}}}'),
  ('links.internal.to_unavailable_page', 'unavailable two', '{"severity":"medium","evidence":{"observations":2}}'),
  ('content.near_duplicate', 'near dup', '{"severity":"low","category":"content"}'),
  ('links.internal.broken', 'broken limitation', '{"severity":"high","attribution":"provider","evidence":{"observations":2}}'),
  ('future.rule', 'future', '{"severity":"low","category":"content"}')) AS v(rule, title, patch);
SELECT pg_temp.finding(current_setting('test.run')::uuid, current_setting('test.p_home')::uuid, rule, title, patch) FROM (VALUES
  ('availability.not_found', 'not found', '{"severity":"critical"}'::jsonb),
  ('availability.server_error', 'server error', '{"severity":"critical"}'),
  ('metadata.title.long', 'title long', '{"severity":"low","category":"metadata"}'),
  ('availability.fetch_failed', 'fetch failed', '{"severity":"low","attribution":"crawler_policy"}')) AS v(rule, title, patch);

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"clerk_e_a","role":"authenticated"}', true);

-- Derivation -------------------------------------------------------------------------------------------------------
SELECT is(pg_temp.levels(public.audit_findings(current_setting('test.project')::uuid, current_setting('test.run')::uuid, '{}', 'title', NULL, 100)),
  '{"broken two": "confirmed", "via redirect two": "confirmed", "canonical two": "confirmed",
    "broken one": "observed", "broken none": "observed", "broken text": "observed", "canonical one": "observed",
    "hreflang nested": "observed", "unavailable two": "observed", "not found": "observed", "server error": "observed",
    "near dup": "advisory", "title long": "advisory", "broken limitation": "limitation", "fetch failed": "limitation",
    "future": "unrated"}'::jsonb,
  'confirmed only with two recorded observations; missing, nested or non-numeric evidence never confirms; single responses are observed; '
  || 'any attribution other than website is a limitation; an unknown rule is unrated');
SELECT is(public.audit_finding(current_setting('test.project')::uuid, current_setting('test.run')::uuid,
    (SELECT id FROM public.analysis_findings WHERE title = 'broken none')) -> 'finding' ->> 'evidence_level', 'observed',
  'the detail derives the same level as the list');
SELECT is((SELECT count(*)::integer FROM audit_internal.rule_levels), 39, 'every dashboard rule has a level (38 site-run rules and the homepage-only rule)');
SELECT is((SELECT string_agg(rule_id, ',' ORDER BY rule_id) FROM audit_internal.rule_levels WHERE level = 'confirmed'),
  'canonical.points_to_non_200,international.hreflang_target_unavailable,links.internal.broken,links.internal.redirects_to_broken',
  'only rules whose evidence records repeated observations can be confirmed');
SELECT is(pg_temp.errcode($$INSERT INTO audit_internal.rule_levels VALUES ('x.y', 'confirmed', NULL)$$), '42501:permission denied for table rule_levels',
  'members cannot change levels');

-- Filter over the whole result, cursors, facets --------------------------------------------------------------------
SELECT is(pg_temp.walk(format($$SELECT public.audit_findings(%L, %L, '{"evidence":["confirmed"]}', 'title', %%s, %%s)$$,
  current_setting('test.project'), current_setting('test.run')), 1), 'broken two,canonical two,via redirect two',
  'the level filter applies on the server: one row per page visits every confirmed finding and nothing else');
SELECT is((public.audit_findings(current_setting('test.project')::uuid, current_setting('test.run')::uuid,
  '{"evidence":["observed"],"severity":["high"]}') ->> 'total')::integer, 3, 'combined with other filters');
SELECT is((public.audit_findings(current_setting('test.project')::uuid, current_setting('test.run')::uuid,
  '{"evidence":["limitation","unrated"]}') ->> 'total')::integer, 3, 'several levels');
SELECT is(pg_temp.errcode(format($$SELECT public.audit_findings(%L, %L, '{"evidence":["certain"]}')$$,
  current_setting('test.project'), current_setting('test.run'))), '22023:INVALID_FILTER', 'unknown levels are rejected');
SELECT is(pg_temp.errcode(format($$SELECT public.audit_findings(%L, %L, '{"evidence":["observed"]}', 'title', %L, 1)$$,
  current_setting('test.project'), current_setting('test.run'),
  public.audit_findings(current_setting('test.project')::uuid, current_setting('test.run')::uuid, '{"evidence":["confirmed"]}', 'title', NULL, 1)
    ->> 'next_cursor')), '22023:INVALID_CURSOR', 'a cursor is bound to the level filter');
SELECT set_config('test.facets', public.audit_finding_facets(current_setting('test.project')::uuid, current_setting('test.run')::uuid,
  '{"evidence":["confirmed"],"severity":["high"]}')::text, true);
SELECT is((current_setting('test.facets')::jsonb ->> 'total')::integer, 2, 'facet total applies every filter (equals the list total)');
SELECT is((current_setting('test.facets')::jsonb ->> 'total')::integer, (public.audit_findings(current_setting('test.project')::uuid,
  current_setting('test.run')::uuid, '{"evidence":["confirmed"],"severity":["high"]}') ->> 'total')::integer, 'same rows as the list');
SELECT is(current_setting('test.facets')::jsonb -> 'by_evidence_level',
  '{"confirmed": 2, "observed": 3, "limitation": 1}'::jsonb, 'levels counted under the other filters (high severity), ignoring the level filter');
SELECT is(current_setting('test.facets')::jsonb -> 'by_severity', '{"high": 2, "medium": 1}'::jsonb,
  'severities counted under the level filter, ignoring the severity filter: the rail shows what another choice gives');
SELECT is((SELECT array_agg(DISTINCT (SELECT sum(value::integer)::numeric FROM jsonb_each_text(f -> dimension)))
           FROM public.audit_finding_facets(current_setting('test.project')::uuid, current_setting('test.run')::uuid) AS f,
                unnest(array['by_severity', 'by_category', 'by_attribution', 'by_origin', 'by_rule', 'by_evidence_level']) AS dimension),
  array[16::numeric], 'without filters every dimension sums to the total');

-- Structured-data types ----------------------------------------------------------------------------------------------
SELECT set_config('test.home', public.audit_page(current_setting('test.project')::uuid, current_setting('test.run')::uuid,
  current_setting('test.p_home')::uuid)::text, true);
SELECT is(current_setting('test.home')::jsonb -> 'page' -> 'structured_data_types', '["Organization", "Product", "LocalBusiness", "Event"]'::jsonb,
  'only exact allowlisted names, in order (URL forms, wrong case, empty and unknown names are not shown)');
SELECT is(current_setting('test.home')::jsonb -> 'page' -> 'structured_data_types_unrecognized', '4'::jsonb, 'their number is');
SELECT is(pg_temp.errcode('SELECT audit_internal.recognized_structured_type(''Product'')'),
  '42501:permission denied for function recognized_structured_type', 'members cannot probe the allowlist function directly');

-- Hreflang ------------------------------------------------------------------------------------------------------------
SELECT is(jsonb_array_length(current_setting('test.home')::jsonb -> 'page' -> 'hreflang'), 50, 'at most 50 alternates in the detail');
SELECT is(current_setting('test.home')::jsonb -> 'page' -> 'hreflang_total', '60'::jsonb, 'with the stored total');
SELECT is(current_setting('test.home')::jsonb -> 'page' -> 'hreflang_invalid', '3'::jsonb, 'and the declarations the extractor rejected');
SELECT is(current_setting('test.home')::jsonb -> 'page' -> 'truncated_fields', '["hreflang"]'::jsonb, 'extractor truncation stays reported');
SELECT is((SELECT jsonb_agg(item ->> 'hreflang' ORDER BY n) FROM jsonb_array_elements(current_setting('test.home')::jsonb -> 'page' -> 'hreflang')
           WITH ORDINALITY AS x(item, n) WHERE n <= 3), '["en-gb", "***", "***"]'::jsonb,
  'codes as the extractor accepts them (lower case; one-letter subtags and more than three subtags masked)');
SELECT is((current_setting('test.home')::jsonb -> 'page' -> 'hreflang' -> 0 ->> 'href'), 'https://e.example/l1?session=***', 'hrefs masked');
SELECT is(length(current_setting('test.home')::jsonb -> 'page' -> 'hreflang' -> 3 ->> 'href'), 300, 'each href at most 300 characters');
SELECT ok((current_setting('test.home')::jsonb -> 'page' -> 'hreflang' -> 3 ->> 'href') LIKE '%…', 'a cut href is marked');

-- Tenant isolation and anonymous access ----------------------------------------------------------------------------
SELECT set_config('request.jwt.claims', '{"sub":"clerk_e_b","role":"authenticated"}', true);
SELECT is(public.audit_finding_facets(current_setting('test.project')::uuid, current_setting('test.run')::uuid, '{"evidence":["confirmed"]}')
  ->> 'status', 'not_found', 'another organization cannot read the facets');
SELECT is(public.audit_findings(current_setting('test.project')::uuid, current_setting('test.run')::uuid, '{"evidence":["confirmed"]}')
  ->> 'status', 'not_found', 'nor the filtered list');
SET LOCAL ROLE anon;
SELECT is(pg_temp.errcode('SELECT level FROM audit_internal.rule_levels'), '42501:permission denied for schema audit_internal',
  'anon cannot read the level table');

SELECT * FROM finish();
ROLLBACK;
