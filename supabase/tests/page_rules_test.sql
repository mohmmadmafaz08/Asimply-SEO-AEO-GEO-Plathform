BEGIN;

SELECT * FROM no_plan();

-- M4.5a: page findings saved with their page (fetched or failed), crawl-scoped internal inlinks.

CREATE FUNCTION pg_temp.link(p_url text, p_internal boolean) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('to_url', p_url, 'to_url_hash', encode(sha256(convert_to(p_url, 'UTF8')), 'hex'),
    'is_internal', p_internal, 'is_fragment', false, 'rel', '[]'::jsonb, 'target_blank', false, 'anchor_text', 'x',
    'in_landmark', 'main', 'occurrences', 1);
$$;
CREATE FUNCTION pg_temp.finding(p_rule text, p_category text) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('rule_id', p_rule, 'rule_version', 1, 'category', p_category, 'severity', 'medium',
    'title', 'Title', 'description', 'Description', 'recommendation', 'Recommendation',
    'evidence', '{"observed": true}'::jsonb, 'subject', NULL);
$$;
CREATE FUNCTION pg_temp.url_id(p_run uuid, p_url text) RETURNS uuid LANGUAGE sql AS $$
  SELECT id FROM public.analysis_crawl_urls WHERE run_id = p_run AND url = p_url;
$$;
GRANT EXECUTE ON FUNCTION pg_temp.link(text, boolean), pg_temp.finding(text, text), pg_temp.url_id(uuid, text)
  TO service_role, authenticated;

-- Fixtures: organization A and B, verified projects with business context.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"clerk_rules_a","role":"authenticated"}', true);
SELECT set_config('test.org_a', public.create_organization('Rules Org A', 'SMB')::text, true);
WITH p AS (
  INSERT INTO public.projects (organization_id, name, domain, normalized_url, verification_method)
  VALUES (current_setting('test.org_a')::uuid, 'Site A', 'a.example', 'https://a.example/', 'html_meta') RETURNING id
) SELECT set_config('test.project_a', (SELECT id::text FROM p), true);
SELECT set_config('request.jwt.claims', '{"sub":"clerk_rules_b","role":"authenticated"}', true);
SELECT set_config('test.org_b', public.create_organization('Rules Org B', 'SMB')::text, true);

SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
UPDATE public.projects SET verification_status = 'verified', verified_at = now()
WHERE organization_id = current_setting('test.org_a')::uuid;
INSERT INTO public.business_contexts (project_id, industry, target_locations, products_services, target_audience, competitor_urls)
SELECT id, 'Software', ARRAY['India'], ARRAY['Apps'], 'Founders', ARRAY[]::text[] FROM public.projects
WHERE organization_id = current_setting('test.org_a')::uuid;

-- Schema: inlinks are unknown until calculated ------------------------------------------------
SELECT is((SELECT is_nullable || ':' || coalesce(column_default, 'none') FROM information_schema.columns
           WHERE table_schema = 'public' AND table_name = 'analysis_pages' AND column_name = 'inlinks_internal'),
  'YES:none', 'inlinks_internal is nullable with no default: unknown until calculated');
SELECT is((SELECT count(*)::integer FROM public.analysis_pages WHERE inlinks_internal = 0), 0,
  'no stored page claims zero inlinks that were never calculated');

-- Homepage runs are unchanged ------------------------------------------------------------------
SELECT set_config('test.home_run',
  public.create_analysis_run(current_setting('test.project_a')::uuid, 'clerk_rules_a') ->> 'run_id', true);
SELECT lives_ok($$ SELECT public.transition_analysis_run(current_setting('test.home_run')::uuid, 'running', 'fetching') $$, 'home fetching');
SELECT set_config('test.home_page', public.save_analysis_page(current_setting('test.home_run')::uuid, 'https://a.example/',
  '{"http_status":200,"title":"A"}'::jsonb, 1, 'rules-home-1')::text, true);
SELECT is((SELECT inlinks_internal FROM public.analysis_pages WHERE id = current_setting('test.home_page')::uuid), NULL,
  'a homepage run page has unknown inlinks, not zero');
SELECT is(public.replace_analysis_findings(current_setting('test.home_run')::uuid, current_setting('test.home_page')::uuid,
  jsonb_build_array(pg_temp.finding('metadata.description.missing', 'metadata'))), 1, 'homepage findings are still saved');
SELECT lives_ok($$ SELECT public.transition_analysis_run(current_setting('test.home_run')::uuid, 'running', 'analysing') $$, 'home analysing');
SELECT lives_ok($$ SELECT public.transition_analysis_run(current_setting('test.home_run')::uuid, 'running', 'saving') $$, 'home saving');
SELECT lives_ok($$ SELECT public.transition_analysis_run(current_setting('test.home_run')::uuid, 'succeeded', 'completed') $$, 'home done');

-- Site run: fetched pages with findings and links ------------------------------------------------
SELECT set_config('test.run',
  public.create_analysis_run(current_setting('test.project_a')::uuid, 'clerk_rules_a', 'site') ->> 'run_id', true);
SELECT lives_ok($$ SELECT public.transition_analysis_run(current_setting('test.run')::uuid, 'running', 'discovering') $$, 'discovering');
SELECT lives_ok($$ SELECT public.transition_analysis_run(current_setting('test.run')::uuid, 'running', 'fetching') $$, 'fetching');
SELECT is(public.enqueue_crawl_urls(current_setting('test.run')::uuid, (SELECT jsonb_agg(jsonb_build_object(
  'url', 'https://a.example/' || p, 'normalized_url', 'https://a.example/' || p,
  'url_hash', encode(sha256(convert_to('https://a.example/' || p, 'UTF8')), 'hex'), 'source', s, 'depth', 1))
  FROM (VALUES ('a', 'sitemap'), ('b', 'link'), ('c', 'link')) AS v(p, s))), 3, 'three URLs enqueued');
SELECT is((SELECT string_agg(url || ':' || source, ',' ORDER BY url) FROM public.claim_crawl_urls(current_setting('test.run')::uuid, 10)),
  'https://a.example/:seed,https://a.example/a:sitemap,https://a.example/b:link,https://a.example/c:link',
  'claims report where each URL was discovered, so the worker knows sitemap-listed pages');

SELECT set_config('test.home_json', jsonb_build_object('http_status', 200, 'fetch_status', 'fetched',
  'links', jsonb_build_array(pg_temp.link('https://a.example/', true), pg_temp.link('https://a.example/a', true),
    pg_temp.link('https://a.example/b', true), pg_temp.link('https://other.example/', false)),
  'findings', jsonb_build_array(pg_temp.finding('metadata.title.missing', 'metadata'),
    pg_temp.finding('canonical.missing', 'canonical')))::text, true);
SELECT set_config('test.p_home', public.save_crawled_page(current_setting('test.run')::uuid,
  pg_temp.url_id(current_setting('test.run')::uuid, 'https://a.example/'), current_setting('test.home_json')::jsonb, 1, 'rules-1')::text, true);
SELECT is(public.save_crawled_page(current_setting('test.run')::uuid,
  pg_temp.url_id(current_setting('test.run')::uuid, 'https://a.example/'), current_setting('test.home_json')::jsonb, 1, 'rules-1'),
  current_setting('test.p_home')::uuid, 'a retried save returns the same page');
SELECT is((SELECT string_agg(rule_id || ':' || scope || ':' || category, ',' ORDER BY rule_id) FROM public.analysis_findings
           WHERE page_id = current_setting('test.p_home')::uuid),
  'canonical.missing:page:canonical,metadata.title.missing:page:metadata', 'page findings are saved with the page, once');
SELECT is((SELECT encode(fingerprint, 'hex') FROM public.analysis_findings
           WHERE page_id = current_setting('test.p_home')::uuid AND rule_id = 'metadata.title.missing'),
  encode(sha256(convert_to('metadata.title.missing|https://a.example/|', 'UTF8')), 'hex'),
  'the fingerprint is sha256(rule|page url|subject), comparable across runs');
SELECT is((SELECT evidence FROM public.analysis_findings WHERE page_id = current_setting('test.p_home')::uuid
           AND rule_id = 'canonical.missing'), '{"observed": true}'::jsonb, 'evidence is stored as given');
SELECT is((SELECT inlinks_internal FROM public.analysis_pages WHERE id = current_setting('test.p_home')::uuid), NULL,
  'inlinks stay unknown while the crawl is running');

SELECT throws_ok(format($$ SELECT public.save_crawled_page(%L::uuid, %L::uuid, %L::jsonb, 1, 'rules-x') $$,
  current_setting('test.run'), pg_temp.url_id(current_setting('test.run')::uuid, 'https://a.example/c'),
  jsonb_build_object('http_status', 200, 'findings', (SELECT jsonb_agg(pg_temp.finding('rule.' || i, 'metadata'))
    FROM generate_series(1, 51) AS i))::text), '22023', NULL, 'more than 50 findings per page is rejected');
SELECT throws_ok(format($$ SELECT public.save_crawled_page(%L::uuid, %L::uuid, %L::jsonb, 1, 'rules-x') $$,
  current_setting('test.run'), pg_temp.url_id(current_setting('test.run')::uuid, 'https://a.example/c'),
  jsonb_build_object('http_status', 200, 'findings', jsonb_build_array(pg_temp.finding('x.y', 'rankings')))::text),
  '23514', NULL, 'a finding outside the known categories is rejected');
SELECT throws_ok(format($$ SELECT public.save_crawled_page(%L::uuid, %L::uuid, %L::jsonb, 1, 'rules-x') $$,
  current_setting('test.run'), pg_temp.url_id(current_setting('test.run')::uuid, 'https://a.example/c'),
  jsonb_build_object('http_status', 200, 'findings', jsonb_build_array(pg_temp.finding('x.y', 'metadata')
    || jsonb_build_object('evidence', jsonb_build_object('big', repeat('x', 40000)))))::text),
  '22023', NULL, 'oversized finding evidence is rejected');
SELECT is((SELECT status FROM public.analysis_crawl_urls WHERE id = pg_temp.url_id(current_setting('test.run')::uuid, 'https://a.example/c')),
  'leased', 'a rejected save leaves the URL and page untouched');

SELECT set_config('test.p_a', public.save_crawled_page(current_setting('test.run')::uuid,
  pg_temp.url_id(current_setting('test.run')::uuid, 'https://a.example/a'), jsonb_build_object('http_status', 200,
    'links', jsonb_build_array(pg_temp.link('https://a.example/', true), pg_temp.link('https://a.example/a', true),
      pg_temp.link('https://a.example/b', true)), 'findings', '[]'::jsonb), 1, 'rules-2')::text, true);

-- Failed pages: stored with their availability finding when the failure is final ----------------
SELECT set_config('test.failed_json', jsonb_build_object('fetch_status', 'failed',
  'signal_status', '{"rendered_head":"unavailable","source_head":"not_checked","content":"unavailable"}'::jsonb,
  'head_source', '{"status":"not_checked","reason":"not_requested"}'::jsonb,
  'findings', jsonb_build_array(pg_temp.finding('availability.fetch_failed', 'availability')))::text, true);
SELECT is(public.complete_crawl_url(current_setting('test.run')::uuid, pg_temp.url_id(current_setting('test.run')::uuid, 'https://a.example/c'),
  'retry', 'FIRECRAWL_SCRAPE_FAILED', current_setting('test.failed_json')::jsonb), 'pending', 'a retried failure stays in the frontier');
SELECT is((SELECT count(*)::integer FROM public.analysis_pages WHERE run_id = current_setting('test.run')::uuid
           AND url = 'https://a.example/c'), 0, 'a failure that will be retried stores no page');
SELECT is(public.complete_crawl_url(current_setting('test.run')::uuid, pg_temp.url_id(current_setting('test.run')::uuid, 'https://a.example/b'),
  'failed', 'FIRECRAWL_SCRAPE_FAILED', current_setting('test.failed_json')::jsonb), 'failed', 'a final failure is recorded');
SELECT is((SELECT fetch_status || ':' || fetch_error_code || ':' || coalesce(http_status::text, 'null') || ':' || source
           FROM public.analysis_pages WHERE run_id = current_setting('test.run')::uuid AND url = 'https://a.example/b'),
  'failed:FIRECRAWL_SCRAPE_FAILED:null:link', 'the failed page is stored with its error code and no status');
SELECT is((SELECT string_agg(f.rule_id, ',') FROM public.analysis_findings f JOIN public.analysis_pages p ON p.id = f.page_id
           WHERE p.run_id = current_setting('test.run')::uuid AND p.url = 'https://a.example/b'),
  'availability.fetch_failed', 'the failed page carries its availability finding');
SELECT is((SELECT c.page_id = p.id FROM public.analysis_crawl_urls c JOIN public.analysis_pages p ON p.run_id = c.run_id AND p.url = c.url
           WHERE c.run_id = current_setting('test.run')::uuid AND c.url = 'https://a.example/b'), true,
  'the frontier entry points at the failed page');
SELECT is(public.complete_crawl_url(current_setting('test.run')::uuid, pg_temp.url_id(current_setting('test.run')::uuid, 'https://a.example/b'),
  'failed', 'FIRECRAWL_SCRAPE_FAILED', current_setting('test.failed_json')::jsonb), 'failed', 'completing again is idempotent');
SELECT is((SELECT count(*)::integer FROM public.analysis_findings f JOIN public.analysis_pages p ON p.id = f.page_id
           WHERE p.run_id = current_setting('test.run')::uuid AND p.url = 'https://a.example/b'), 1, 'and stores nothing twice');
SELECT is((SELECT pages_done FROM public.analysis_runs WHERE id = current_setting('test.run')::uuid), 3,
  'progress counts fetched and failed page rows alike');
SELECT throws_ok(format($$ SELECT public.complete_crawl_url(%L::uuid, %L::uuid, 'failed', 'X', '[]'::jsonb) $$,
  current_setting('test.run'), pg_temp.url_id(current_setting('test.run')::uuid, 'https://a.example/c')),
  '22023', NULL, 'a failed page must be an object');

-- Inlinks: distinct linking pages, no self-links, written with the summary ------------------------
SELECT lives_ok($$ SELECT public.transition_analysis_run(current_setting('test.run')::uuid, 'running', 'verifying_links') $$, 'verifying');
SELECT lives_ok($$ SELECT public.transition_analysis_run(current_setting('test.run')::uuid, 'running', 'aggregating') $$, 'aggregating');
SELECT lives_ok($$ SELECT public.write_run_summary(current_setting('test.run')::uuid) $$, 'summary written');
SELECT is((SELECT string_agg(replace(url, 'https://a.example', '') || '=' || coalesce(inlinks_internal::text, 'null'), ',' ORDER BY url)
           FROM public.analysis_pages WHERE run_id = current_setting('test.run')::uuid),
  '/=1,/a=1,/b=2', 'inlinks count distinct observed linking pages, never the page itself; failed pages get them too');
SELECT lives_ok($$ SELECT public.write_run_summary(current_setting('test.run')::uuid) $$, 'writing the summary again is safe');
SELECT is((SELECT sum(inlinks_internal)::integer FROM public.analysis_pages WHERE run_id = current_setting('test.run')::uuid), 4,
  'recalculating gives the same counts');
SELECT is((SELECT pages_by_status_class FROM public.analysis_run_summaries WHERE run_id = current_setting('test.run')::uuid),
  '{"2xx": 2, "failed": 1}'::jsonb, 'failed pages are their own status class, not unknown');
SELECT is((SELECT findings_total FROM public.analysis_run_summaries WHERE run_id = current_setting('test.run')::uuid), 3,
  'the summary counts the persisted page findings');

-- Tenancy and service-role-only writes ------------------------------------------------------------
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"clerk_rules_b","role":"authenticated"}', true);
SELECT is((SELECT count(*)::integer FROM public.analysis_findings WHERE organization_id = current_setting('test.org_a')::uuid), 0,
  'organization B cannot read A findings');
SELECT is((SELECT count(*)::integer FROM public.analysis_pages WHERE organization_id = current_setting('test.org_a')::uuid), 0,
  'organization B cannot read A pages, failed or fetched');
SELECT set_config('request.jwt.claims', '{"sub":"clerk_rules_a","role":"authenticated"}', true);
SELECT is((SELECT count(*)::integer FROM public.analysis_findings WHERE run_id = current_setting('test.run')::uuid), 3,
  'a member reads their own page findings');
SELECT throws_ok($$ SELECT public.save_crawled_page(current_setting('test.run')::uuid, gen_random_uuid(), '{}'::jsonb, 1, 'k') $$,
  '42501', NULL, 'browser roles cannot save pages or findings');
SELECT throws_ok($$ SELECT public.complete_crawl_url(current_setting('test.run')::uuid, gen_random_uuid(), 'failed', 'X', '{}'::jsonb) $$,
  '42501', NULL, 'browser roles cannot record failed pages');
SELECT throws_ok($$ SELECT public.write_run_summary(current_setting('test.run')::uuid) $$,
  '42501', NULL, 'browser roles cannot recalculate inlinks');
SELECT throws_ok($$ UPDATE public.analysis_pages SET inlinks_internal = 99 $$, '42501', NULL, 'browser roles cannot write inlinks');

SELECT * FROM finish();
ROLLBACK;
