BEGIN;

SELECT * FROM no_plan();

-- M4.5c: site rule snapshot (site_rule_input), idempotent site findings with affected pages
-- (save_site_findings), summary aggregation, stage guards, cancellation and tenant isolation.

CREATE FUNCTION pg_temp.hash(p_url text) RETURNS text LANGUAGE sql AS $$
  SELECT encode(sha256(convert_to(p_url, 'UTF8')), 'hex');
$$;
CREATE FUNCTION pg_temp.link(p_url text) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('to_url', p_url, 'to_url_hash', pg_temp.hash(p_url), 'is_internal', true, 'is_fragment', false);
$$;
CREATE FUNCTION pg_temp.url_id(p_url text) RETURNS uuid LANGUAGE sql AS $$
  SELECT id FROM public.analysis_crawl_urls WHERE run_id = current_setting('test.run')::uuid AND url = p_url;
$$;
CREATE FUNCTION pg_temp.page_id(p_url text) RETURNS text LANGUAGE sql AS $$
  SELECT id::text FROM public.analysis_pages WHERE run_id = current_setting('test.run')::uuid AND url = p_url;
$$;
CREATE FUNCTION pg_temp.finding(p_rule text, p_subject text, p_page text, p_pages text[], p_category text DEFAULT 'metadata',
  p_attribution text DEFAULT 'website') RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('rule_id', p_rule, 'rule_version', 1, 'category', p_category, 'severity', 'medium', 'title', 'Title',
    'description', 'Description', 'recommendation', 'Recommendation', 'evidence', jsonb_build_object('pages_total', cardinality(p_pages)),
    'subject', p_subject, 'attribution', p_attribution, 'page_id', p_page, 'page_ids', to_jsonb(p_pages));
$$;
GRANT EXECUTE ON FUNCTION pg_temp.hash(text), pg_temp.link(text), pg_temp.url_id(text), pg_temp.page_id(text),
  pg_temp.finding(text, text, text, text[], text, text) TO service_role, authenticated;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"clerk_site_a","role":"authenticated"}', true);
SELECT set_config('test.org_a', public.create_organization('Site Rules Org A', 'SMB')::text, true);
WITH p AS (INSERT INTO public.projects (organization_id, name, domain, normalized_url, verification_method)
  VALUES (current_setting('test.org_a')::uuid, 'Site rules', 's.example', 'https://s.example/', 'html_meta') RETURNING id)
SELECT set_config('test.project', (SELECT id::text FROM p), true);
SELECT set_config('request.jwt.claims', '{"sub":"clerk_site_b","role":"authenticated"}', true);
SELECT set_config('test.org_b', public.create_organization('Site Rules Org B', 'SMB')::text, true);

SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
UPDATE public.projects SET verification_status = 'verified', verified_at = now() WHERE id = current_setting('test.project')::uuid;
INSERT INTO public.business_contexts (project_id, industry, target_locations, products_services, target_audience, competitor_urls)
VALUES (current_setting('test.project')::uuid, 'Software', ARRAY['India'], ARRAY['Apps'], 'Founders', ARRAY[]::text[]);
SELECT set_config('test.run', public.create_analysis_run(current_setting('test.project')::uuid, 'clerk_site_a', 'site') ->> 'run_id', true);
SELECT lives_ok($$ SELECT public.transition_analysis_run(current_setting('test.run')::uuid, 'running', 'discovering') $$, 'discovering');
SELECT is(public.enqueue_crawl_urls(current_setting('test.run')::uuid, jsonb_build_array(
  jsonb_build_object('url', 'https://s.example/a', 'normalized_url', 'https://s.example/a', 'url_hash', pg_temp.hash('https://s.example/a'), 'source', 'sitemap', 'depth', 1),
  jsonb_build_object('url', 'https://s.example/dead', 'normalized_url', 'https://s.example/dead', 'url_hash', pg_temp.hash('https://s.example/dead'), 'source', 'link', 'depth', 1),
  jsonb_build_object('url', 'https://s.example/private', 'normalized_url', 'https://s.example/private', 'url_hash', pg_temp.hash('https://s.example/private'),
    'source', 'link', 'depth', 1, 'skip_reason', 'robots'))), 3, 'frontier');
SELECT is(public.record_sitemap_membership(current_setting('test.run')::uuid, jsonb_build_array(pg_temp.hash('https://s.example/a'))), 1, 'sitemap');
SELECT lives_ok($$ SELECT public.record_crawl_discovery(current_setting('test.run')::uuid, 'found', 1, 1000, true) $$,
  'discovery records that the sitemap read was cut at a limit');
SELECT is((SELECT sitemap_truncated FROM public.analysis_runs WHERE id = current_setting('test.run')::uuid), true, 'sitemap truncation persisted');
SELECT lives_ok($$ SELECT public.transition_analysis_run(current_setting('test.run')::uuid, 'running', 'fetching') $$, 'fetching');
SELECT is((SELECT count(*)::integer FROM public.claim_crawl_urls(current_setting('test.run')::uuid, 10)), 3, 'three pages claimed');
SELECT lives_ok($$ SELECT public.save_crawled_page(current_setting('test.run')::uuid, pg_temp.url_id('https://s.example/'),
  jsonb_build_object('http_status', 200, 'title', 'Same', 'links', jsonb_build_array(pg_temp.link('https://s.example/gone'),
    pg_temp.link('https://s.example/private'), pg_temp.link('https://s.example/a'), pg_temp.link('https://s.example/dead'))), 1, 'site-1') $$, 'home saved');
SELECT lives_ok($$ SELECT public.save_crawled_page(current_setting('test.run')::uuid, pg_temp.url_id('https://s.example/a'),
  jsonb_build_object('http_status', 200, 'title', 'Same', 'links', jsonb_build_array(pg_temp.link('https://s.example/gone'))), 1, 'site-2') $$, 'a saved');
SELECT lives_ok($$ SELECT public.save_crawled_page(current_setting('test.run')::uuid, pg_temp.url_id('https://s.example/dead'),
  jsonb_build_object('http_status', 404, 'findings', jsonb_build_array(jsonb_build_object('rule_id', 'availability.not_found', 'rule_version', 1,
    'category', 'availability', 'severity', 'high', 'title', 'Not found', 'description', 'Not found', 'recommendation', 'Fix',
    'evidence', '{}'::jsonb, 'subject', NULL, 'attribution', 'website'))), 1, 'site-3') $$, 'dead saved with its confirmed finding');
SELECT lives_ok($$ SELECT public.transition_analysis_run(current_setting('test.run')::uuid, 'running', 'verifying_links') $$, 'verifying');
INSERT INTO public.analysis_url_checks (run_id, project_id, organization_id, url, url_hash, state, outcome, requests, http_status, method,
  attempts, observations, broken_via_redirect)
SELECT id, project_id, organization_id, 'https://s.example/gone', sha256(convert_to('https://s.example/gone', 'UTF8')), 'done',
  'confirmed_broken', 4, 404, 'get', 2, '[{"outcome":"broken_candidate"},{"outcome":"broken_candidate"}]', false
FROM public.analysis_runs WHERE id = current_setting('test.run')::uuid;
SELECT throws_ok($$ SELECT public.site_rule_input(current_setting('test.run')::uuid) $$, 'AT002', NULL, 'the snapshot is read only while aggregating');
SELECT lives_ok($$ SELECT public.transition_analysis_run(current_setting('test.run')::uuid, 'running', 'aggregating') $$, 'aggregating');

-- Snapshot -------------------------------------------------------------------------------------------------
SELECT set_config('test.input', public.site_rule_input(current_setting('test.run')::uuid)::text, true);
SELECT is((current_setting('test.input')::jsonb ->> 'seed_url'), 'https://s.example/', 'seed');
SELECT is(jsonb_array_length(current_setting('test.input')::jsonb -> 'pages'), 3, 'every page of the run, fetched or not');
SELECT is((SELECT p ->> 'inlinks' FROM jsonb_array_elements(current_setting('test.input')::jsonb -> 'pages') AS p
           WHERE p ->> 'url' = 'https://s.example/a'), '1', 'crawl-scoped inlinks are calculated first');
SELECT is((SELECT (p ->> 'in_sitemap') || ':' || (p ->> 'title') FROM jsonb_array_elements(current_setting('test.input')::jsonb -> 'pages') AS p
           WHERE p ->> 'url' = 'https://s.example/a'), 'true:Same', 'sitemap membership and head fields');
SELECT is((SELECT p ->> 'unavailable' FROM jsonb_array_elements(current_setting('test.input')::jsonb -> 'pages') AS p
           WHERE p ->> 'url' = 'https://s.example/dead'), 'availability.not_found', 'a confirmed availability problem is flagged');
SELECT is((SELECT string_agg((t ->> 'kind') || ':' || replace(t ->> 'url', 'https://s.example', '') || ':' || (t ->> 'source_pages_total')
             || ':' || jsonb_array_length(t -> 'source_page_ids'), ',' ORDER BY t ->> 'url')
           FROM jsonb_array_elements(current_setting('test.input')::jsonb -> 'link_targets') AS t),
  'page:/dead:1:1,check:/gone:2:2,robots:/private:1:1',
  'linked targets carry their outcome and every linking page, including crawled pages with an observed problem');
SELECT is((SELECT t ->> 'page_id' FROM jsonb_array_elements(current_setting('test.input')::jsonb -> 'link_targets') AS t WHERE t ->> 'kind' = 'page'),
  pg_temp.page_id('https://s.example/dead'), 'the crawled error page is identified');
SELECT is(current_setting('test.input')::jsonb -> 'coverage' -> 'skipped', '{"robots": 1}'::jsonb, 'frontier coverage by skip reason');
SELECT is((current_setting('test.input')::jsonb -> 'coverage') - 'skipped' - 'fetched' - 'failed' - 'pending' - 'leased' - 'partial',
  '{"sitemap_truncated": true, "frontier_limit_reached": false}'::jsonb, 'discovery bounds are part of the coverage');

-- Saving findings ------------------------------------------------------------------------------------------
SELECT set_config('test.findings', jsonb_build_array(
  pg_temp.finding('metadata.title.duplicate', 'title:abc', NULL, ARRAY[pg_temp.page_id('https://s.example/'), pg_temp.page_id('https://s.example/a')]),
  pg_temp.finding('links.internal.broken', 'url:gone', NULL, ARRAY[pg_temp.page_id('https://s.example/'), pg_temp.page_id('https://s.example/a')], 'links'),
  pg_temp.finding('canonical.points_to_non_200', 'canonical:x', pg_temp.page_id('https://s.example/a'), ARRAY[pg_temp.page_id('https://s.example/a')], 'canonical')
)::text, true);
SELECT is(public.save_site_findings(current_setting('test.run')::uuid, current_setting('test.findings')::jsonb, '{"metadata.title.duplicate":{"findings":1}}',
  '{"detected":5,"stored":3,"omitted":2}'),
  3, 'three findings stored');
SELECT is(public.save_site_findings(current_setting('test.run')::uuid, current_setting('test.findings')::jsonb, '{"metadata.title.duplicate":{"findings":1}}',
  '{"detected":5,"stored":3,"omitted":2}'),
  0, 'a retry stores nothing again');
SELECT is((SELECT string_agg(rule_id || ':' || scope || ':' || (page_id IS NOT NULL)::text || ':' || (SELECT count(*) FROM public.analysis_finding_pages fp WHERE fp.finding_id = f.id),
             ',' ORDER BY rule_id) FROM public.analysis_findings f WHERE run_id = current_setting('test.run')::uuid AND rule_id NOT LIKE 'availability.%'),
  'canonical.points_to_non_200:page:true:1,links.internal.broken:site:false:2,metadata.title.duplicate:site:false:2',
  'site and page scopes; each finding lists its affected pages once');
SELECT is((SELECT count(*)::integer FROM public.analysis_findings WHERE run_id = current_setting('test.run')::uuid AND rule_id = 'availability.not_found'), 1,
  'page-level findings are preserved');
SELECT throws_ok(format($$ SELECT public.save_site_findings(%L::uuid, %L::jsonb, '{}', '{"detected":1,"stored":1,"omitted":0}') $$, current_setting('test.run'),
  jsonb_build_array(pg_temp.finding('metadata.title.duplicate', 's', NULL, ARRAY[gen_random_uuid()::text]))), '22023', NULL,
  'affected pages must belong to the run');
SELECT throws_ok(format($$ SELECT public.save_site_findings(%L::uuid, %L::jsonb, '{}', '{"detected":1,"stored":1,"omitted":0}') $$, current_setting('test.run'),
  jsonb_build_array(pg_temp.finding('metadata.title.duplicate', 's', NULL, ARRAY[]::text[]))), '22023', NULL, 'a finding needs affected pages');
SELECT throws_ok(format($$ SELECT public.save_site_findings(%L::uuid, %L::jsonb, '{}', '{"detected":1,"stored":1,"omitted":0}') $$, current_setting('test.run'),
  jsonb_build_array(pg_temp.finding('x.y', 's', NULL, ARRAY[pg_temp.page_id('https://s.example/')], 'availability'))), '22023', NULL,
  'site rules use site categories only');
SELECT throws_ok(format($$ SELECT public.save_site_findings(%L::uuid, %L::jsonb, '{}', '{"detected":1,"stored":1,"omitted":0}') $$, current_setting('test.run'),
  jsonb_build_array(pg_temp.finding('x.y', 's', NULL, ARRAY[pg_temp.page_id('https://s.example/')], 'links', 'provider'))), '22023', NULL,
  'site findings are website findings');
SELECT throws_ok(format($$ SELECT public.save_site_findings(%L::uuid, %L::jsonb, '{}', '{"detected":1,"stored":1,"omitted":0}') $$, current_setting('test.run'),
  jsonb_build_array(pg_temp.finding('x.y', 's', pg_temp.page_id('https://s.example/'), ARRAY[pg_temp.page_id('https://s.example/a')], 'links'))), '22023', NULL,
  'the page a finding is about must be among its affected pages');

-- Summary ------------------------------------------------------------------------------------------------
SELECT lives_ok($$ SELECT public.write_run_summary(current_setting('test.run')::uuid) $$, 'summary');
SELECT is((SELECT jsonb_build_object('coverage', site_rule_coverage, 'duplicates', duplicate_groups, 'broken_sources', broken_link_source_pages,
             'by_rule', findings_by_rule, 'direct_http', usage -> 'direct_http', 'skipped', crawl_limitations -> 'skipped_by_reason')
           FROM public.analysis_run_summaries WHERE run_id = current_setting('test.run')::uuid),
  '{"coverage": {"metadata.title.duplicate": {"findings": 1}}, "duplicates": 1, "broken_sources": 2,
    "by_rule": {"availability.not_found": 1, "canonical.points_to_non_200": 1, "links.internal.broken": 1, "metadata.title.duplicate": 1},
    "direct_http": {"link_check_requests": 4}, "skipped": {"robots": 1}}'::jsonb,
  'coverage is kept; duplicates, affected source pages, findings by rule, limitations and own HTTP usage are aggregated');
SELECT throws_ok(format($$ SELECT public.save_site_findings(%L::uuid, %L::jsonb, '{}', '{"detected":4,"stored":3,"omitted":2}') $$,
  current_setting('test.run'), current_setting('test.findings')), '22023', NULL, 'totals must satisfy detected = stored + omitted');
SELECT throws_ok(format($$ SELECT public.save_site_findings(%L::uuid, %L::jsonb, '{}', '{"detected":2,"stored":2,"omitted":0}') $$,
  current_setting('test.run'), current_setting('test.findings')), '22023', NULL, 'stored must be the number of findings sent');
SELECT is((SELECT string_agg(origin || ':' || n, ',' ORDER BY origin) FROM (SELECT origin, count(*) AS n FROM public.analysis_findings
           WHERE run_id = current_setting('test.run')::uuid GROUP BY origin) AS o), 'page_rule:1,site_rule:3', 'each finding records its origin');
SELECT is((SELECT jsonb_build_object('total', findings_total, 'page', page_findings, 'stored', site_findings_stored,
             'omitted', site_findings_omitted, 'detected', site_findings_detected)
           FROM public.analysis_run_summaries WHERE run_id = current_setting('test.run')::uuid),
  '{"total": 4, "page": 1, "stored": 3, "omitted": 2, "detected": 5}'::jsonb,
  'page findings and stored site findings add up to the total; omitted site findings are counted apart, never twice');
SELECT is((SELECT (usage -> 'firecrawl' ->> 'requests')::integer FROM public.analysis_run_summaries WHERE run_id = current_setting('test.run')::uuid),
  (SELECT coalesce(sum(request_count), 0)::integer FROM public.provider_usage WHERE run_id = current_setting('test.run')::uuid AND provider = 'firecrawl'),
  'Firecrawl usage is reported apart from direct HTTP requests');

-- Cancellation, tenancy, service-role only ----------------------------------------------------------------
SELECT lives_ok($$ SELECT public.transition_analysis_run(current_setting('test.run')::uuid, 'failed', 'failed', 'RUN_CANCELLED') $$, 'cancelled');
SELECT throws_ok(format($$ SELECT public.save_site_findings(%L::uuid, %L::jsonb, '{}', '{"detected":3,"stored":3,"omitted":0}') $$, current_setting('test.run'), current_setting('test.findings')),
  'AT002', NULL, 'a cancelled run takes no site findings');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"clerk_site_a","role":"authenticated"}', true);
SELECT is((SELECT count(*)::integer FROM public.analysis_finding_pages WHERE organization_id = current_setting('test.org_a')::uuid), 5,
  'members read their affected pages');
SELECT set_config('request.jwt.claims', '{"sub":"clerk_site_b","role":"authenticated"}', true);
SELECT is((SELECT count(*)::integer FROM public.analysis_finding_pages WHERE organization_id = current_setting('test.org_a')::uuid), 0,
  'organization B cannot read A affected pages');
SELECT is((SELECT count(*)::integer FROM public.analysis_findings WHERE organization_id = current_setting('test.org_a')::uuid), 0,
  'nor A findings');
SELECT throws_ok($$ SELECT public.site_rule_input(current_setting('test.run')::uuid) $$, '42501', NULL, 'browser roles cannot read the snapshot');
SELECT throws_ok($$ SELECT public.save_site_findings(current_setting('test.run')::uuid, '[]', '{}', '{}') $$, '42501', NULL,
  'browser roles cannot save site findings');
SELECT throws_ok($$ INSERT INTO public.analysis_finding_pages (finding_id, page_id, run_id, project_id, organization_id)
  SELECT gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid() $$, '42501', NULL,
  'browser roles cannot write affected pages');

SELECT * FROM finish();
ROLLBACK;
