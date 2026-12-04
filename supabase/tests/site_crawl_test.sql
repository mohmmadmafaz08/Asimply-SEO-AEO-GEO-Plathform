BEGIN;

SELECT * FROM no_plan();

-- Fixtures ------------------------------------------------------------------------
-- Organization A (owner + viewer) and organization B (two projects), all verified with
-- business context. The helper counts rows of one organization through the caller's RLS.
CREATE FUNCTION pg_temp.org_rows(p_table text, p_org uuid) RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE n bigint;
BEGIN
  EXECUTE format('SELECT count(*) FROM public.%I WHERE organization_id = $1', p_table) INTO n USING p_org;
  RETURN n;
EXCEPTION WHEN insufficient_privilege THEN
  RETURN -1;  -- the table is closed to browser roles (M4.6.1)
END $$;
GRANT EXECUTE ON FUNCTION pg_temp.org_rows(text, uuid) TO authenticated, anon;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"clerk_crawl_a","role":"authenticated"}', true);
SELECT set_config('test.org_a', public.create_organization('Crawl Org A', 'SMB')::text, true);
WITH p AS (
  INSERT INTO public.projects (organization_id, name, domain, normalized_url, verification_method)
  VALUES (current_setting('test.org_a')::uuid, 'Site A', 'a.example', 'https://a.example/', 'html_meta') RETURNING id
) SELECT set_config('test.project_a', (SELECT id::text FROM p), true);

SELECT set_config('request.jwt.claims', '{"sub":"clerk_crawl_b","role":"authenticated"}', true);
SELECT set_config('test.org_b', public.create_organization('Crawl Org B', 'Agency')::text, true);
WITH p AS (
  INSERT INTO public.projects (organization_id, name, domain, normalized_url, verification_method)
  VALUES (current_setting('test.org_b')::uuid, 'Site B', 'b.example', 'https://b.example/', 'html_meta') RETURNING id
) SELECT set_config('test.project_b', (SELECT id::text FROM p), true);
WITH p AS (
  INSERT INTO public.projects (organization_id, name, domain, normalized_url, verification_method)
  VALUES (current_setting('test.org_b')::uuid, 'Site B2', 'b2.example', 'https://b2.example/', 'html_meta') RETURNING id
) SELECT set_config('test.project_b2', (SELECT id::text FROM p), true);

SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
UPDATE public.projects SET verification_status = 'verified', verified_at = now()
WHERE organization_id IN (current_setting('test.org_a')::uuid, current_setting('test.org_b')::uuid);
INSERT INTO public.business_contexts (project_id, industry, target_locations, products_services, target_audience, competitor_urls)
SELECT id, 'Software', ARRAY['India'], ARRAY['Apps'], 'Founders', ARRAY[]::text[] FROM public.projects
WHERE organization_id IN (current_setting('test.org_a')::uuid, current_setting('test.org_b')::uuid);
INSERT INTO public.organization_members (organization_id, user_id, role)
VALUES (current_setting('test.org_a')::uuid, 'clerk_crawl_viewer', 'viewer');

-- Schema ----------------------------------------------------------------------------
SELECT has_table('public', t, t || ' exists') FROM unnest(ARRAY[
  'analysis_crawl_configs', 'crawl_budget_reservations', 'analysis_crawl_urls', 'analysis_page_links',
  'analysis_url_checks', 'analysis_structured_data', 'analysis_page_headings', 'analysis_page_images',
  'analysis_page_questions', 'analysis_entity_observations', 'analysis_finding_pages', 'analysis_run_summaries'
]) AS t;
SELECT is(
  (SELECT count(*)::integer FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relname LIKE ANY (ARRAY['analysis_%', 'crawl_%', 'provider_usage'])
     AND NOT (c.relrowsecurity AND c.relforcerowsecurity)),
  0, 'every analysis, crawl and usage table has RLS enabled and forced');
SELECT is(
  (SELECT count(*)::integer FROM information_schema.role_table_grants
   WHERE table_schema = 'public' AND grantee IN ('anon', 'authenticated')
     AND (table_name LIKE 'analysis_%' OR table_name LIKE 'crawl_%')
     AND (grantee = 'anon' OR privilege_type <> 'SELECT')),
  0, 'browser roles have no write grants and anon has no grants on crawl tables');
SELECT is(
  (SELECT count(DISTINCT tc.table_name)::integer FROM information_schema.table_constraints tc
   WHERE tc.table_schema = 'public' AND tc.constraint_type = 'FOREIGN KEY'
     AND tc.table_name IN ('analysis_crawl_configs', 'crawl_budget_reservations', 'analysis_crawl_urls',
       'analysis_page_links', 'analysis_url_checks', 'analysis_structured_data', 'analysis_page_headings',
       'analysis_page_images', 'analysis_page_questions', 'analysis_entity_observations',
       'analysis_finding_pages', 'analysis_run_summaries')
     AND EXISTS (SELECT 1 FROM information_schema.key_column_usage k
                 WHERE k.constraint_name = tc.constraint_name AND k.table_schema = 'public' AND k.table_name = tc.table_name
                   AND k.column_name = 'organization_id')),
  12, 'every new table has a tenant foreign key that includes organization_id');

-- Homepage runs keep working (M2/M3 path) and now hold a budget reservation ------------
SELECT set_config('test.home_run',
  public.create_analysis_run(current_setting('test.project_a')::uuid, 'clerk_crawl_a') ->> 'run_id', true);
SELECT is((SELECT scope || '/' || page_limit FROM public.analysis_runs WHERE id = current_setting('test.home_run')::uuid),
  'homepage/1', 'the default scope is still a one-page homepage run');
SELECT is((SELECT reserved FROM public.crawl_budget_reservations WHERE run_id = current_setting('test.home_run')::uuid),
  1, 'a homepage run reserves one provider request');
SELECT lives_ok($$ SELECT public.transition_analysis_run(current_setting('test.home_run')::uuid, 'running', 'fetching') $$,
  'homepage queued -> fetching');
SELECT set_config('test.home_page', public.save_analysis_page(current_setting('test.home_run')::uuid, 'https://a.example/',
  '{"http_status":200,"title":"A"}'::jsonb, 1, 'home-usage-1')::text, true);
SELECT is(public.replace_analysis_findings(current_setting('test.home_run')::uuid, current_setting('test.home_page')::uuid,
  '[{"rule_id":"metadata.description.missing","rule_version":1,"category":"metadata","severity":"low","title":"t","description":"d","recommendation":"r"}]'::jsonb),
  1, 'homepage findings are still saved');
SELECT is((SELECT encode(fingerprint, 'hex') FROM public.analysis_findings WHERE run_id = current_setting('test.home_run')::uuid),
  encode(sha256(convert_to('metadata.description.missing|https://a.example/|', 'UTF8')), 'hex'),
  'a page finding fingerprint is sha256(rule|page url|subject)');
SELECT lives_ok($$ SELECT public.transition_analysis_run(current_setting('test.home_run')::uuid, 'running', 'analysing') $$,
  'homepage fetching -> analysing is still allowed');
SELECT lives_ok($$ SELECT public.transition_analysis_run(current_setting('test.home_run')::uuid, 'running', 'saving') $$,
  'homepage analysing -> saving');
SELECT lives_ok($$ SELECT public.transition_analysis_run(current_setting('test.home_run')::uuid, 'succeeded', 'completed') $$,
  'homepage saving -> succeeded');
SELECT is((SELECT status FROM public.crawl_budget_reservations WHERE run_id = current_setting('test.home_run')::uuid),
  'released', 'a finished run releases its reservation');

-- Creating a site run ----------------------------------------------------------------
SELECT throws_ok($$ SELECT public.create_analysis_run(current_setting('test.project_a')::uuid, 'clerk_crawl_a', 'everything') $$,
  '22023', NULL, 'an unknown scope is rejected');
SELECT throws_ok($$ SELECT public.create_analysis_run(current_setting('test.project_a')::uuid, 'clerk_crawl_viewer', 'site') $$,
  '42501', NULL, 'a viewer cannot start a site run');
SELECT throws_ok($$ SELECT public.create_analysis_run(current_setting('test.project_a')::uuid, 'clerk_crawl_b', 'site') $$,
  '42501', NULL, 'a member of another organization cannot start a site run');

SELECT set_config('test.site_run',
  public.create_analysis_run(current_setting('test.project_a')::uuid, 'clerk_crawl_a', 'site') ->> 'run_id', true);
SELECT is((public.create_analysis_run(current_setting('test.project_a')::uuid, 'clerk_crawl_a', 'site') ->> 'created')::boolean,
  false, 'starting again returns the active site run');
SELECT is((SELECT scope || '/' || page_limit || '/' || engine_version FROM public.analysis_runs
           WHERE id = current_setting('test.site_run')::uuid), 'site/10/v2', 'a site run defaults to 10 pages on engine v2');
SELECT is((SELECT max_pages || '/' || max_depth FROM public.analysis_crawl_configs WHERE run_id = current_setting('test.site_run')::uuid),
  '10/5', 'the crawl configuration is stored with the run');
SELECT is((SELECT reserved FROM public.crawl_budget_reservations WHERE run_id = current_setting('test.site_run')::uuid),
  10, 'a site run reserves one request per page');
SELECT is((SELECT url || '|' || depth || '|' || source || '|' || status FROM public.analysis_crawl_urls
           WHERE run_id = current_setting('test.site_run')::uuid),
  'https://a.example/|0|seed|pending', 'the frontier is seeded with the verified URL');
SELECT is((SELECT url_hash FROM public.analysis_crawl_urls WHERE run_id = current_setting('test.site_run')::uuid),
  sha256(convert_to('https://a.example/', 'UTF8')), 'url_hash is sha256 of the normalized URL');

-- Site-run state machine ---------------------------------------------------------------
SELECT throws_ok($$ SELECT public.transition_analysis_run(current_setting('test.site_run')::uuid, 'running', 'fetching') $$,
  'AT001', NULL, 'a site run must start with discovery');
SELECT lives_ok($$ SELECT public.transition_analysis_run(current_setting('test.site_run')::uuid, 'running', 'discovering') $$,
  'site queued -> discovering');
SELECT throws_ok($$ SELECT public.transition_analysis_run(current_setting('test.site_run')::uuid, 'running', 'analysing') $$,
  'AT001', NULL, 'a site run cannot take the homepage path');
SELECT lives_ok($$ SELECT public.transition_analysis_run(current_setting('test.site_run')::uuid, 'running', 'fetching') $$,
  'site discovering -> fetching');

-- Frontier: enqueue, claim, save, fail, lease expiry ------------------------------------
SELECT is(public.enqueue_crawl_urls(current_setting('test.site_run')::uuid, jsonb_build_array(
  jsonb_build_object('url', 'https://a.example/', 'normalized_url', 'https://a.example/',
    'url_hash', encode(sha256(convert_to('https://a.example/', 'UTF8')), 'hex'), 'source', 'link', 'depth', 1),
  jsonb_build_object('url', 'https://a.example/faq', 'normalized_url', 'https://a.example/faq',
    'url_hash', encode(sha256(convert_to('https://a.example/faq', 'UTF8')), 'hex'), 'source', 'link', 'depth', 1),
  jsonb_build_object('url', 'https://a.example/work', 'normalized_url', 'https://a.example/work',
    'url_hash', encode(sha256(convert_to('https://a.example/work', 'UTF8')), 'hex'), 'source', 'sitemap', 'depth', 1),
  jsonb_build_object('url', 'https://a.example/deep', 'normalized_url', 'https://a.example/deep',
    'url_hash', encode(sha256(convert_to('https://a.example/deep', 'UTF8')), 'hex'), 'source', 'link', 'depth', 6),
  jsonb_build_object('url', 'https://a.example/private', 'normalized_url', 'https://a.example/private',
    'url_hash', encode(sha256(convert_to('https://a.example/private', 'UTF8')), 'hex'), 'source', 'link', 'depth', 1,
    'skip_reason', 'robots')
)), 4, 'new URLs are added once; the known seed URL is ignored');
SELECT is(public.enqueue_crawl_urls(current_setting('test.site_run')::uuid, jsonb_build_array(
  jsonb_build_object('url', 'https://a.example/faq', 'normalized_url', 'https://a.example/faq',
    'url_hash', encode(sha256(convert_to('https://a.example/faq', 'UTF8')), 'hex'), 'source', 'link', 'depth', 1)
)), 0, 'enqueueing the same URL again adds nothing');
SELECT is((SELECT status || ':' || skip_reason FROM public.analysis_crawl_urls
           WHERE run_id = current_setting('test.site_run')::uuid AND url = 'https://a.example/deep'),
  'skipped:depth', 'a URL beyond the maximum depth is recorded as skipped');
SELECT is((SELECT status || ':' || skip_reason FROM public.analysis_crawl_urls
           WHERE run_id = current_setting('test.site_run')::uuid AND url = 'https://a.example/private'),
  'skipped:robots', 'a URL the worker excluded is recorded with its reason');
SELECT throws_ok($$ SELECT public.enqueue_crawl_urls(current_setting('test.site_run')::uuid,
  '[{"url":"javascript:alert(1)","normalized_url":"javascript:alert(1)","url_hash":"00","source":"link","depth":1}]'::jsonb) $$,
  '22023', NULL, 'a malformed frontier entry is rejected');

SELECT is((SELECT string_agg(url, ',' ORDER BY depth, url) FROM public.claim_crawl_urls(current_setting('test.site_run')::uuid, 2)),
  'https://a.example/,https://a.example/faq', 'claims take the shallowest pending URLs first');
SELECT is((SELECT requests_issued FROM public.crawl_budget_reservations WHERE run_id = current_setting('test.site_run')::uuid),
  2, 'each claimed URL consumes one reserved request');
SELECT is((SELECT count(*)::integer FROM public.analysis_crawl_urls
           WHERE run_id = current_setting('test.site_run')::uuid AND status = 'leased' AND attempts = 1 AND lease_until > now()),
  2, 'claimed URLs are leased');

SELECT set_config('test.seed_url', (SELECT id::text FROM public.analysis_crawl_urls
  WHERE run_id = current_setting('test.site_run')::uuid AND url = 'https://a.example/'), true);
SELECT set_config('test.faq_url', (SELECT id::text FROM public.analysis_crawl_urls
  WHERE run_id = current_setting('test.site_run')::uuid AND url = 'https://a.example/faq'), true);
SELECT set_config('test.page_json', jsonb_build_object(
  'final_url', 'https://a.example/', 'http_status', 200, 'fetch_status', 'fetched',
  'title', 'Studio', 'meta_description', 'We build apps.', 'lang', 'en',
  'canonical_url', NULL, 'canonical_kind', 'missing', 'meta_robots', NULL, 'indexability', 'indexable',
  'indexability_reasons', '[]'::jsonb, 'hreflang', '[]'::jsonb, 'h1_count', 1, 'word_count', 420,
  'internal_link_count', 1, 'external_link_count', 1,
  'content_hash', encode(sha256(convert_to('content', 'UTF8')), 'hex'), 'simhash', 1234567890123,
  'structured_data_types', '["Organization"]'::jsonb, 'redirect_chain', '[]'::jsonb,
  'social', '{"og:title":"Studio","twitter:card":"summary_large_image"}'::jsonb,
  'head_source', '{"title":"Studio","canonical_url":null}'::jsonb, 'head_source_differs', '[]'::jsonb,
  'content_stats', '{"paragraphs":4,"lists":1,"tables":0}'::jsonb,
  'signal_status', '{"rendered_head":"collected","source_head":"collected","response_headers":"unavailable","structured_data":"collected"}'::jsonb,
  'headings', '[{"level":1,"text":"Studio","in_landmark":"main","is_question":false},{"level":2,"text":"Do you work with startups?","in_landmark":"main","is_question":true}]'::jsonb,
  'links', jsonb_build_array(
    jsonb_build_object('to_url', 'https://a.example/faq', 'to_url_hash', encode(sha256(convert_to('https://a.example/faq', 'UTF8')), 'hex'),
      'is_internal', true, 'is_fragment', false, 'rel', '[]'::jsonb, 'target_blank', false, 'anchor_text', 'FAQ', 'in_landmark', 'nav', 'occurrences', 2),
    jsonb_build_object('to_url', 'https://social.example/studio', 'to_url_hash', encode(sha256(convert_to('https://social.example/studio', 'UTF8')), 'hex'),
      'is_internal', false, 'is_fragment', false, 'rel', '["noreferrer"]'::jsonb, 'target_blank', true, 'anchor_text', 'Follow', 'in_landmark', 'footer', 'occurrences', 1)),
  'images', '[{"src":"https://a.example/sky.jpg","alt":"","width":1920,"height":1088,"loading":"lazy","in_landmark":"main","is_external":false}]'::jsonb,
  'questions', '[{"source_kind":"heading","question":"Do you work with startups?","answer_present":true,"answer_words":24,"in_faq_section":true}]'::jsonb,
  'entities', '[{"kind":"organization_name","value":"Studio","source":"json-ld","observed_in":"rendered"}]'::jsonb,
  'structured_data', '[{"format":"json-ld","observed_in":"rendered","types":["Organization"],"parse_ok":true,"item_count":1,"property_keys":["name","url"]}]'::jsonb
)::text, true);

SELECT set_config('test.site_page', public.save_crawled_page(current_setting('test.site_run')::uuid,
  current_setting('test.seed_url')::uuid, current_setting('test.page_json')::jsonb, 1, 'site-usage-seed')::text, true);
SELECT is(public.save_crawled_page(current_setting('test.site_run')::uuid, current_setting('test.seed_url')::uuid,
  current_setting('test.page_json')::jsonb, 1, 'site-usage-seed'), current_setting('test.site_page')::uuid,
  'saving the same crawled URL again returns the same page');
SELECT is((SELECT status || ':' || (page_id = current_setting('test.site_page')::uuid)::text FROM public.analysis_crawl_urls
           WHERE id = current_setting('test.seed_url')::uuid), 'fetched:true', 'the frontier entry points at its page');
SELECT is((SELECT ARRAY[
    (SELECT count(*) FROM public.analysis_page_headings WHERE page_id = current_setting('test.site_page')::uuid),
    (SELECT count(*) FROM public.analysis_page_links WHERE page_id = current_setting('test.site_page')::uuid),
    (SELECT count(*) FROM public.analysis_page_images WHERE page_id = current_setting('test.site_page')::uuid),
    (SELECT count(*) FROM public.analysis_page_questions WHERE page_id = current_setting('test.site_page')::uuid),
    (SELECT count(*) FROM public.analysis_entity_observations WHERE page_id = current_setting('test.site_page')::uuid),
    (SELECT count(*) FROM public.analysis_structured_data WHERE page_id = current_setting('test.site_page')::uuid)]::integer[]),
  ARRAY[2, 2, 1, 1, 1, 1], 'page evidence is stored once, even after a retried save');
SELECT is((SELECT count(*)::integer FROM public.provider_usage WHERE run_id = current_setting('test.site_run')::uuid),
  1, 'a retried save records provider usage once');
SELECT is((SELECT pages_done FROM public.analysis_runs WHERE id = current_setting('test.site_run')::uuid),
  1, 'progress counts saved pages');
SELECT is((SELECT headings FROM public.analysis_pages WHERE id = current_setting('test.site_page')::uuid),
  '[{"level":1,"text":"Studio"},{"level":2,"text":"Do you work with startups?"}]'::jsonb,
  'the M3 heading outline is still filled for site pages');
SELECT is((SELECT signal_status ->> 'response_headers' FROM public.analysis_pages WHERE id = current_setting('test.site_page')::uuid),
  'unavailable', 'unavailable signals are distinguished from collected ones');
SELECT is((SELECT signal_status ? 'images' FROM public.analysis_pages WHERE id = current_setting('test.site_page')::uuid),
  false, 'a signal family that was not checked is absent, not empty');
SELECT throws_ok(format($$ SELECT public.save_crawled_page(%L::uuid, %L::uuid, %L::jsonb, 1, 'bad-signal') $$,
  current_setting('test.site_run'), current_setting('test.faq_url'),
  (current_setting('test.page_json')::jsonb || '{"signal_status":{"links":"maybe"}}'::jsonb)::text),
  '23514', NULL, 'an unknown signal status is rejected');
SELECT throws_ok(format($$ SELECT public.save_crawled_page(%L::uuid, %L::uuid, %L::jsonb, 1, 'too-many-links') $$,
  current_setting('test.site_run'), current_setting('test.faq_url'),
  (current_setting('test.page_json')::jsonb || jsonb_build_object('links', (SELECT jsonb_agg(jsonb_build_object(
    'to_url', 'https://a.example/p' || i, 'to_url_hash', encode(sha256(convert_to('https://a.example/p' || i, 'UTF8')), 'hex'),
    'is_internal', true, 'is_fragment', false, 'rel', '[]'::jsonb, 'target_blank', false, 'anchor_text', 'p',
    'in_landmark', 'main', 'occurrences', 1)) FROM generate_series(1, 501) AS i)))::text),
  '22023', NULL, 'more than 500 links per page is rejected');

SELECT is(public.complete_crawl_url(current_setting('test.site_run')::uuid, current_setting('test.faq_url')::uuid, 'retry', 'FIRECRAWL_TIMEOUT'),
  'pending', 'a retryable failure returns the URL to the frontier');
SELECT is((SELECT count(*)::integer FROM public.claim_crawl_urls(current_setting('test.site_run')::uuid, 10)),
  2, 'the retried URL and the remaining pending URL are claimed');
SELECT is(public.complete_crawl_url(current_setting('test.site_run')::uuid, current_setting('test.faq_url')::uuid, 'failed', 'HTTP_ERROR'),
  'failed', 'a permanent failure is recorded');
SELECT is((SELECT pages_failed FROM public.analysis_runs WHERE id = current_setting('test.site_run')::uuid),
  1, 'failed pages are counted on the run');
UPDATE public.analysis_crawl_urls SET lease_until = now() - interval '1 minute'
WHERE run_id = current_setting('test.site_run')::uuid AND status = 'leased';
SELECT is(public.release_expired_crawl_leases(), 1, 'an expired lease is released');
SELECT is((SELECT status FROM public.analysis_crawl_urls WHERE run_id = current_setting('test.site_run')::uuid
           AND url = 'https://a.example/work'), 'pending', 'a released URL is pending again');

-- Findings: page and site scope, fingerprints ---------------------------------------------
SELECT throws_ok(format($$ INSERT INTO public.analysis_findings (run_id, page_id, project_id, organization_id, scope, rule_id,
     rule_version, category, severity, title, description, recommendation, fingerprint)
   VALUES (%L, NULL, %L, %L, 'page', 'x', 1, 'links', 'low', 't', 'd', 'r', sha256('page-without-page')) $$,
  current_setting('test.site_run'), current_setting('test.project_a'), current_setting('test.org_a')),
  '23514', NULL, 'a page finding needs a page');
INSERT INTO public.analysis_findings (run_id, page_id, project_id, organization_id, scope, rule_id, rule_version,
  category, severity, title, description, recommendation, subject, fingerprint)
VALUES (current_setting('test.site_run')::uuid, NULL, current_setting('test.project_a')::uuid, current_setting('test.org_a')::uuid,
  'site', 'metadata.title.duplicate', 1, 'metadata', 'medium', 'Duplicate title', 'd', 'r', 'Studio', sha256('dup-title'));
SELECT throws_ok(format($$ INSERT INTO public.analysis_findings (run_id, page_id, project_id, organization_id, scope, rule_id,
     rule_version, category, severity, title, description, recommendation, fingerprint)
   VALUES (%L, NULL, %L, %L, 'site', 'metadata.title.duplicate', 1, 'metadata', 'medium', 't', 'd', 'r', sha256('dup-title')) $$,
  current_setting('test.site_run'), current_setting('test.project_a'), current_setting('test.org_a')),
  '23505', NULL, 'a finding fingerprint is unique within a run');
SELECT is((SELECT severity_rank FROM public.analysis_findings WHERE run_id = current_setting('test.site_run')::uuid
           AND fingerprint = sha256('dup-title')), 3::smallint, 'severity_rank is derived from severity');

-- Budget: reservations are held by active runs and enforced at claim time -----------------
INSERT INTO public.organization_usage_limits (organization_id, max_firecrawl_requests_per_30_days)
VALUES (current_setting('test.org_b')::uuid, 3);
SELECT set_config('test.run_b',
  public.create_analysis_run(current_setting('test.project_b')::uuid, 'clerk_crawl_b', 'site') ->> 'run_id', true);
SELECT is((SELECT page_limit FROM public.analysis_runs WHERE id = current_setting('test.run_b')::uuid),
  3, 'the page limit is capped by the remaining request budget');
SELECT throws_ok($$ SELECT public.create_analysis_run(current_setting('test.project_b2')::uuid, 'clerk_crawl_b', 'site') $$,
  'AL002', NULL, 'budget reserved by an active run is not available to another run');
SELECT lives_ok($$ SELECT public.transition_analysis_run(current_setting('test.run_b')::uuid, 'running', 'discovering') $$, 'B discovering');
SELECT lives_ok($$ SELECT public.transition_analysis_run(current_setting('test.run_b')::uuid, 'running', 'fetching') $$, 'B fetching');
SELECT is(public.enqueue_crawl_urls(current_setting('test.run_b')::uuid, (SELECT jsonb_agg(jsonb_build_object(
  'url', 'https://b.example/p' || i, 'normalized_url', 'https://b.example/p' || i,
  'url_hash', encode(sha256(convert_to('https://b.example/p' || i, 'UTF8')), 'hex'), 'source', 'link', 'depth', 1))
  FROM generate_series(1, 5) AS i)), 5, 'B frontier grows');
SELECT is((SELECT count(*)::integer FROM public.claim_crawl_urls(current_setting('test.run_b')::uuid, 10)),
  3, 'claims stop at the reserved request budget');
SELECT is((SELECT count(*)::integer FROM public.claim_crawl_urls(current_setting('test.run_b')::uuid, 10)),
  0, 'no further claims once the budget is used');
SELECT set_config('test.b_seed', (SELECT id::text FROM public.analysis_crawl_urls
  WHERE run_id = current_setting('test.run_b')::uuid AND depth = 0), true);
SELECT set_config('test.page_b', public.save_crawled_page(current_setting('test.run_b')::uuid, current_setting('test.b_seed')::uuid,
  current_setting('test.page_json')::jsonb || '{"final_url":"https://b.example/"}'::jsonb, 1, 'b-usage-seed')::text, true);
SELECT lives_ok($$ SELECT public.transition_analysis_run(current_setting('test.run_b')::uuid, 'running', 'verifying_links') $$,
  'B fetching -> verifying_links');
SELECT is((SELECT count(*)::integer FROM public.analysis_crawl_urls WHERE run_id = current_setting('test.run_b')::uuid
           AND status = 'skipped' AND skip_reason = 'budget'), 3, 'unclaimed URLs are recorded as skipped for budget');
SELECT lives_ok($$ SELECT public.transition_analysis_run(current_setting('test.run_b')::uuid, 'running', 'aggregating') $$, 'B aggregating');
SELECT lives_ok($$ SELECT public.transition_analysis_run(current_setting('test.run_b')::uuid, 'running', 'saving') $$, 'B saving');
SELECT lives_ok($$ SELECT public.transition_analysis_run(current_setting('test.run_b')::uuid, 'succeeded', 'completed') $$, 'B succeeded');
SELECT is((SELECT partial FROM public.analysis_runs WHERE id = current_setting('test.run_b')::uuid),
  true, 'a run that left URLs unfetched is marked partial');
SELECT throws_ok($$ SELECT public.enqueue_crawl_urls(current_setting('test.run_b')::uuid,
  '[{"url":"https://b.example/x","normalized_url":"https://b.example/x","url_hash":"aa","source":"link","depth":1}]'::jsonb) $$,
  'AT002', NULL, 'a finished run accepts no frontier changes');
SELECT set_config('test.run_b2',
  public.create_analysis_run(current_setting('test.project_b2')::uuid, 'clerk_crawl_b', 'site') ->> 'run_id', true);
SELECT is((SELECT reserved FROM public.crawl_budget_reservations WHERE run_id = current_setting('test.run_b2')::uuid),
  2, 'after release only recorded usage counts against the budget');

-- Tenant isolation of the link graph and finding pages -------------------------------------
SELECT throws_ok(format($$ INSERT INTO public.analysis_page_links (run_id, project_id, organization_id, page_id, to_url,
     to_url_hash, is_internal, is_fragment, target_blank, in_landmark, occurrences)
   VALUES (%L, %L, %L, %L, 'https://x.example/', sha256('x'), false, false, false, 'main', 1) $$,
  current_setting('test.run_b'), current_setting('test.project_b'), current_setting('test.org_b'), current_setting('test.site_page')),
  '23503', NULL, 'a link cannot attach a page from another tenant');
SELECT throws_ok(format($$ INSERT INTO public.analysis_finding_pages (finding_id, page_id, run_id, project_id, organization_id)
   SELECT f.id, %L, %L, %L, %L FROM public.analysis_findings f WHERE f.fingerprint = sha256('dup-title') $$,
  current_setting('test.page_b'), current_setting('test.run_b'), current_setting('test.project_b'), current_setting('test.org_b')),
  '23503', NULL, 'a finding cannot list pages of another tenant');

-- Reads are tenant-scoped; browser roles cannot write or call backend functions ---------------
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"clerk_crawl_a","role":"authenticated"}', true);
SELECT is(pg_temp.org_rows(t, current_setting('test.org_b')::uuid), 0::bigint, 'organization A cannot read B rows in ' || t)
FROM unnest(ARRAY['analysis_crawl_urls', 'analysis_pages', 'analysis_page_links']) AS t;
SELECT is(pg_temp.org_rows(t, current_setting('test.org_a')::uuid), -1::bigint, 'browser roles cannot read ' || t || ' at all, own rows included')
FROM unnest(ARRAY['analysis_crawl_configs', 'crawl_budget_reservations', 'analysis_page_headings', 'analysis_page_images', 'analysis_page_questions', 'analysis_entity_observations', 'analysis_structured_data', 'provider_usage']) AS t;
SELECT ok(pg_temp.org_rows('analysis_page_links', current_setting('test.org_a')::uuid) > 0, 'a member reads their own link graph');
SELECT throws_ok(format($$ INSERT INTO public.analysis_crawl_urls (run_id, project_id, organization_id, url, normalized_url,
     url_hash, source, depth) VALUES (%L, %L, %L, 'https://a.example/x', 'https://a.example/x', '\x00', 'link', 1) $$,
  current_setting('test.site_run'), current_setting('test.project_a'), current_setting('test.org_a')),
  '42501', NULL, 'a member cannot write the frontier directly');
SELECT throws_ok($$ DELETE FROM public.analysis_page_links $$, '42501', NULL, 'a member cannot delete link rows');
SELECT throws_ok($$ SELECT public.claim_crawl_urls(current_setting('test.site_run')::uuid, 1) $$,
  '42501', NULL, 'a member cannot claim frontier URLs');
SELECT throws_ok($$ SELECT public.enqueue_crawl_urls(current_setting('test.site_run')::uuid, '[]'::jsonb) $$,
  '42501', NULL, 'a member cannot enqueue URLs');

SELECT set_config('request.jwt.claims', '{"sub":"clerk_crawl_b","role":"authenticated"}', true);
SELECT is(pg_temp.org_rows(t, current_setting('test.org_a')::uuid), 0::bigint, 'organization B cannot read A rows in ' || t)
FROM unnest(ARRAY['analysis_crawl_urls', 'analysis_pages', 'analysis_page_links', 'analysis_findings']) AS t;
SELECT is(pg_temp.org_rows(t, current_setting('test.org_a')::uuid), -1::bigint, 'organization B cannot read ' || t || ' at all')
FROM unnest(ARRAY['analysis_crawl_configs', 'crawl_budget_reservations', 'analysis_page_headings', 'analysis_page_images', 'analysis_page_questions', 'analysis_entity_observations', 'analysis_structured_data', 'provider_usage']) AS t;

SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claims', '{"role":"anon"}', true);
SELECT throws_ok($$ SELECT count(*) FROM public.analysis_crawl_urls $$, '42501', NULL, 'anonymous users cannot read the frontier');

SELECT * FROM finish();
ROLLBACK;
