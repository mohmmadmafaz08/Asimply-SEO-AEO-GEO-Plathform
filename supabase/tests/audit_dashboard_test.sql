BEGIN;

SELECT * FROM no_plan();

-- M4.7a: dashboard projections. Overview distributions (indexability, reasons, canonical kinds, sitemap), indexability
-- reasons in the page list, masked hreflang and allowlisted structured-data types on the page detail, incoming internal
-- links (values, equality with the stored inlink count, cursor walk, binding), tenant isolation and anonymous access.

CREATE FUNCTION pg_temp.h(p_url text) RETURNS bytea LANGUAGE sql AS $$ SELECT sha256(convert_to(p_url, 'UTF8')) $$;
CREATE FUNCTION pg_temp.run(p_project uuid) RETURNS uuid LANGUAGE sql AS $$
  INSERT INTO public.analysis_runs (project_id, organization_id, requested_by, scope, page_limit, status, stage, finished_at, engine_version)
  SELECT p.id, p.organization_id, 'clerk_d_a', 'site', 10, 'succeeded', 'completed', now(), 'v2' FROM public.projects p WHERE p.id = p_project
  RETURNING id;
$$;
CREATE FUNCTION pg_temp.page(p_run uuid, p_path text, p_patch jsonb DEFAULT '{}') RETURNS uuid LANGUAGE sql AS $$
  INSERT INTO public.analysis_pages (run_id, project_id, organization_id, url, normalized_url, url_hash, fetch_status, http_status, title,
    word_count, depth, source, canonical_kind, indexability, indexability_reasons, hreflang, structured_data_types)
  SELECT r.id, r.project_id, r.organization_id, 'https://d.example' || p_path, 'https://d.example' || p_path, pg_temp.h('https://d.example' || p_path),
    coalesce(p_patch ->> 'fetch_status', 'fetched'),
    CASE WHEN p_patch ? 'http_status' THEN (p_patch ->> 'http_status')::integer ELSE 200 END, 'Title ' || p_path, 300, 1, 'link',
    p_patch ->> 'canonical_kind', p_patch ->> 'indexability',
    CASE WHEN p_patch ? 'reasons' THEN array(SELECT jsonb_array_elements_text(p_patch -> 'reasons')) END,
    p_patch -> 'hreflang', CASE WHEN p_patch ? 'types' THEN array(SELECT jsonb_array_elements_text(p_patch -> 'types')) END
  FROM public.analysis_runs r WHERE r.id = p_run RETURNING id;
$$;
CREATE FUNCTION pg_temp.link(p_from uuid, p_path text, p_internal boolean DEFAULT true, p_occurrences integer DEFAULT 1) RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.analysis_page_links (run_id, project_id, organization_id, page_id, to_url, to_url_hash, is_internal, occurrences)
  SELECT p.run_id, p.project_id, p.organization_id, p.id, 'https://d.example' || p_path, pg_temp.h('https://d.example' || p_path), p_internal, p_occurrences
  FROM public.analysis_pages p WHERE p.id = p_from;
$$;
CREATE FUNCTION pg_temp.crawl(p_run uuid, p_path text, p_in_sitemap boolean) RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.analysis_crawl_urls (run_id, project_id, organization_id, url, normalized_url, url_hash, source, depth, status, page_id, in_sitemap)
  SELECT p.run_id, p.project_id, p.organization_id, p.url, p.normalized_url, p.url_hash, 'link', 1, 'fetched', p.id, p_in_sitemap
  FROM public.analysis_pages p WHERE p.run_id = p_run AND p.url_hash = pg_temp.h('https://d.example' || p_path);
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
DO $$
DECLARE fn regprocedure;
BEGIN
  FOR fn IN SELECT p.oid::regprocedure FROM pg_proc p WHERE p.pronamespace = pg_my_temp_schema() LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role, authenticated, anon', fn);
  END LOOP;
END $$;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"clerk_d_a","role":"authenticated"}', true);
SELECT set_config('test.org', public.create_organization('Dashboard Org', 'SMB')::text, true);
WITH p AS (INSERT INTO public.projects (organization_id, name, domain, normalized_url, verification_method)
  VALUES (current_setting('test.org')::uuid, 'Dashboard site', 'd.example', 'https://d.example/', 'html_meta') RETURNING id)
SELECT set_config('test.project', (SELECT id::text FROM p), true);
SELECT set_config('request.jwt.claims', '{"sub":"clerk_d_b","role":"authenticated"}', true);
SELECT public.create_organization('Dashboard Other Org', 'SMB');

SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
SELECT set_config('test.run', pg_temp.run(current_setting('test.project')::uuid)::text, true);
SELECT set_config('test.p_' || name, pg_temp.page(current_setting('test.run')::uuid, path, patch)::text, true) FROM (VALUES
  ('home', '/', '{"canonical_kind":"self","indexability":"indexable","reasons":[],
     "hreflang":[{"hreflang":"en","href":"https://d.example/?session=abc"},{"hreflang":"de-at","href":"https://d.example/de/u/john%40d.example"},
                 {"hreflang":"<script>","href":"https://d.example/x"},{"hreflang":"x-default","href":"https://d.example/"}],
     "types":["Organization","WebSite","https://evil.example/?k=v","Product Offer"]}'::jsonb),
  ('noindex', '/private', '{"canonical_kind":"self","indexability":"non_indexable","reasons":["noindex_meta_rendered","noindex_header"]}'),
  ('canon', '/dup', '{"canonical_kind":"other","indexability":"non_indexable","reasons":["canonical_points_elsewhere"]}'),
  ('gone', '/gone', '{"http_status":404,"canonical_kind":"missing","indexability":"non_indexable","reasons":["http_status_404","future_reason"]}'),
  ('failed', '/failed', '{"fetch_status":"failed","http_status":null}'),
  ('a', '/a', '{"canonical_kind":"self","indexability":"indexable","reasons":[]}'),
  ('b', '/b', '{"canonical_kind":"self","indexability":"unknown"}')) AS v(name, path, patch);
SELECT pg_temp.crawl(current_setting('test.run')::uuid, path, listed) FROM (VALUES ('/', true), ('/private', true), ('/a', false)) AS v(path, listed);
-- Links to /a: from / (internal, twice), /dup and /b (internal), /private (external: not an inlink), /a itself (self: not counted).
SELECT pg_temp.link(current_setting('test.p_home')::uuid, '/a', true, 2);
SELECT pg_temp.link(current_setting('test.p_canon')::uuid, '/a');
SELECT pg_temp.link(current_setting('test.p_b')::uuid, '/a');
SELECT pg_temp.link(current_setting('test.p_noindex')::uuid, '/a', false);
SELECT pg_temp.link(current_setting('test.p_a')::uuid, '/a');
SELECT app_private.calculate_internal_inlinks(current_setting('test.run')::uuid);

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"clerk_d_a","role":"authenticated"}', true);
SELECT set_config('test.overview', public.audit_run_overview(current_setting('test.project')::uuid, current_setting('test.run')::uuid)::text, true);

-- Overview distributions ------------------------------------------------------------------------------------------
SELECT is(current_setting('test.overview')::jsonb -> 'pages' -> 'by_indexability',
  '{"indexable": 2, "non_indexable": 3, "unknown": 1, "not_collected": 1}'::jsonb, 'pages by indexability (failed page: not collected)');
SELECT is(current_setting('test.overview')::jsonb -> 'pages' -> 'by_indexability_reason',
  '{"noindex_meta_rendered": 1, "noindex_header": 1, "canonical_points_elsewhere": 1, "non_2xx_status": 1, "other": 1}'::jsonb,
  'pages per allowlisted reason; status reasons grouped, unknown reasons counted as other (never passed through)');
SELECT is(current_setting('test.overview')::jsonb -> 'pages' -> 'by_canonical_kind',
  '{"self": 4, "other": 1, "missing": 1, "not_collected": 1}'::jsonb, 'pages by canonical kind');
SELECT is((current_setting('test.overview')::jsonb -> 'pages' ->> 'in_sitemap')::integer, 2, 'pages known listed in a sitemap');
SELECT is(current_setting('test.overview')::jsonb -> 'pages' -> 'by_status_class', '{"2xx": 5, "4xx": 1, "failed": 1}'::jsonb,
  'existing distribution unchanged');
SELECT is((current_setting('test.overview')::jsonb -> 'pages' ->> 'total')::integer, 7, 'existing totals unchanged');

-- Page list: reasons ------------------------------------------------------------------------------------------------
SELECT is((SELECT item -> 'indexability_reasons' FROM jsonb_array_elements(public.audit_pages(current_setting('test.project')::uuid,
    current_setting('test.run')::uuid, '{"indexability":["non_indexable"]}', 'url') -> 'items') AS item WHERE item ->> 'title' = 'Title /private'),
  '["noindex_meta_rendered", "noindex_header"]'::jsonb, 'the page list carries the indexability reasons');
SELECT is((public.audit_pages(current_setting('test.project')::uuid, current_setting('test.run')::uuid, '{"indexability":["non_indexable"]}', 'url')
  ->> 'total')::integer, 3, 'filtered total matches the overview distribution');

-- Page detail: masked hreflang, allowlisted types -------------------------------------------------------------------
SELECT set_config('test.home', public.audit_page(current_setting('test.project')::uuid, current_setting('test.run')::uuid,
  current_setting('test.p_home')::uuid)::text, true);
SELECT is(current_setting('test.home')::jsonb -> 'page' -> 'hreflang',
  '[{"hreflang":"en","href":"https://d.example/?session=***"},{"hreflang":"de-at","href":"https://d.example/de/u/***"},
    {"hreflang":"***","href":"https://d.example/x"},{"hreflang":"x-default","href":"https://d.example/"}]'::jsonb,
  'hreflang: query values and encoded e-mail masked, an implausible language code replaced');
SELECT is(current_setting('test.home')::jsonb -> 'page' -> 'structured_data_types', '["Organization", "WebSite"]'::jsonb,
  'structured-data types: only allowlisted schema.org names are shown (M4.7 corrections)');
SELECT is(current_setting('test.home')::jsonb -> 'page' -> 'structured_data_types_unrecognized', '2'::jsonb,
  'unrecognized names are counted, never shown');
SELECT is(current_setting('test.home')::jsonb -> 'page' -> 'truncated_fields', '[]'::jsonb, 'truncated fields reported');
SELECT is(public.audit_page(current_setting('test.project')::uuid, current_setting('test.run')::uuid, current_setting('test.p_a')::uuid)
  -> 'page' -> 'hreflang', 'null'::jsonb, 'no declaration: null, not an empty list');
SELECT is(pg_temp.errcode('SELECT hreflang FROM public.analysis_pages LIMIT 1'), '42501:permission denied for table analysis_pages',
  'the raw hreflang stays unreadable');
SELECT is(pg_temp.errcode('SELECT structured_data_types FROM public.analysis_pages LIMIT 1'), '42501:permission denied for table analysis_pages',
  'the raw types stay unreadable');
SELECT is((SELECT count(*)::integer FROM public.analysis_pages WHERE run_id = current_setting('test.run')::uuid AND hreflang_display IS NOT NULL), 1,
  'the display projections are readable directly (RLS applies)');

-- Incoming internal links -----------------------------------------------------------------------------------------
SELECT set_config('test.in', public.audit_page_inlinks(current_setting('test.project')::uuid, current_setting('test.run')::uuid,
  current_setting('test.p_a')::uuid)::text, true);
SELECT is((current_setting('test.in')::jsonb ->> 'total')::integer, 3, 'three other pages link to /a internally (external and self links excluded)');
SELECT is((current_setting('test.in')::jsonb ->> 'total')::integer,
  (public.audit_page(current_setting('test.project')::uuid, current_setting('test.run')::uuid, current_setting('test.p_a')::uuid) -> 'page' ->> 'inlinks_internal')::integer,
  'the list total equals the stored inlink count');
SELECT is((SELECT item ->> 'occurrences' FROM jsonb_array_elements(current_setting('test.in')::jsonb -> 'items') AS item WHERE item ->> 'title' = 'Title /'),
  '2', 'occurrences per referring page');
SELECT is((SELECT item ->> 'url' FROM jsonb_array_elements(current_setting('test.in')::jsonb -> 'items') AS item WHERE item ->> 'title' = 'Title /'),
  'https://d.example/', 'referring page URL is the masked display URL');
SELECT is(pg_temp.walk(format('SELECT public.audit_page_inlinks(%L, %L, %L, %%s, %%s)', current_setting('test.project'), current_setting('test.run'),
  current_setting('test.p_a')), 1), 'Title /,Title /b,Title /dup', 'walking one row at a time returns every referrer once, in URL order');
SELECT is(public.audit_page_inlinks(current_setting('test.project')::uuid, current_setting('test.run')::uuid, current_setting('test.p_home')::uuid) ->> 'total',
  '0', 'a page nobody links to: total 0');
SELECT is(pg_temp.errcode(format('SELECT public.audit_page_inlinks(%L, %L, %L, %L)', current_setting('test.project'), current_setting('test.run'),
  current_setting('test.p_home'), public.audit_page_inlinks(current_setting('test.project')::uuid, current_setting('test.run')::uuid,
  current_setting('test.p_a')::uuid, NULL, 1) ->> 'next_cursor')), '22023:INVALID_CURSOR', 'a cursor is bound to its page');
SELECT is(pg_temp.errcode(format('SELECT public.audit_page_inlinks(%L, %L, %L, %L)', current_setting('test.project'), current_setting('test.run'),
  current_setting('test.p_a'), 'not-a-cursor!')), '22023:INVALID_CURSOR', 'malformed cursor refused');
SELECT is(public.audit_page_inlinks(current_setting('test.project')::uuid, current_setting('test.run')::uuid, gen_random_uuid()) ->> 'status',
  'not_found', 'unknown page');

-- Tenant isolation and anonymous access ----------------------------------------------------------------------------
SELECT set_config('request.jwt.claims', '{"sub":"clerk_d_b","role":"authenticated"}', true);
SELECT is(public.audit_page_inlinks(current_setting('test.project')::uuid, current_setting('test.run')::uuid, current_setting('test.p_a')::uuid)
  ->> 'status', 'not_found', 'another organization cannot read the incoming links');
SELECT is(public.audit_run_overview(current_setting('test.project')::uuid, current_setting('test.run')::uuid) ->> 'status', 'not_found',
  'nor the overview');
SELECT is((SELECT count(*)::integer FROM public.analysis_pages WHERE run_id = current_setting('test.run')::uuid), 0,
  'nor any page row (with its display projections)');
SET LOCAL ROLE anon;
SELECT is(pg_temp.errcode(format('SELECT public.audit_page_inlinks(%L, %L, %L)', current_setting('test.project'), current_setting('test.run'),
  current_setting('test.p_a'))), '42501:permission denied for function audit_page_inlinks', 'anon cannot execute it');

SELECT * FROM finish();
ROLLBACK;
