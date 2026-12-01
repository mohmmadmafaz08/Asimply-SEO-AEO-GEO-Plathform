BEGIN;

SELECT * FROM no_plan();

-- M4.5a follow-up: failure attribution, website-only health metrics, sitemap membership separate
-- from discovery source, FAQ answer truncation round trip, and page count consistency.

CREATE FUNCTION pg_temp.hash(p_url text) RETURNS text LANGUAGE sql AS $$
  SELECT encode(sha256(convert_to(p_url, 'UTF8')), 'hex');
$$;
CREATE FUNCTION pg_temp.finding(p_rule text, p_category text, p_severity text, p_attribution text) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('rule_id', p_rule, 'rule_version', 1, 'category', p_category, 'severity', p_severity,
    'title', 'Title', 'description', 'Description', 'recommendation', 'Recommendation', 'evidence', '{}'::jsonb,
    'subject', NULL, 'attribution', p_attribution);
$$;
CREATE FUNCTION pg_temp.url_id(p_run uuid, p_url text) RETURNS uuid LANGUAGE sql AS $$
  SELECT id FROM public.analysis_crawl_urls WHERE run_id = p_run AND url = p_url;
$$;
GRANT EXECUTE ON FUNCTION pg_temp.hash(text), pg_temp.finding(text, text, text, text), pg_temp.url_id(uuid, text)
  TO service_role, authenticated;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"clerk_attr_a","role":"authenticated"}', true);
SELECT set_config('test.org_a', public.create_organization('Attribution Org A', 'SMB')::text, true);
WITH p AS (
  INSERT INTO public.projects (organization_id, name, domain, normalized_url, verification_method)
  VALUES (current_setting('test.org_a')::uuid, 'Site A', 'a.example', 'https://a.example/', 'html_meta') RETURNING id
) SELECT set_config('test.project_a', (SELECT id::text FROM p), true);
SELECT set_config('request.jwt.claims', '{"sub":"clerk_attr_b","role":"authenticated"}', true);
SELECT set_config('test.org_b', public.create_organization('Attribution Org B', 'SMB')::text, true);

SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
UPDATE public.projects SET verification_status = 'verified', verified_at = now()
WHERE organization_id = current_setting('test.org_a')::uuid;
INSERT INTO public.business_contexts (project_id, industry, target_locations, products_services, target_audience, competitor_urls)
SELECT id, 'Software', ARRAY['India'], ARRAY['Apps'], 'Founders', ARRAY[]::text[] FROM public.projects
WHERE organization_id = current_setting('test.org_a')::uuid;

SELECT set_config('test.run',
  public.create_analysis_run(current_setting('test.project_a')::uuid, 'clerk_attr_a', 'site') ->> 'run_id', true);
SELECT lives_ok($$ SELECT public.transition_analysis_run(current_setting('test.run')::uuid, 'running', 'discovering') $$, 'discovering');

-- Sitemap membership is independent of the discovery source ---------------------------------------
SELECT is(public.enqueue_crawl_urls(current_setting('test.run')::uuid, jsonb_build_array(
  jsonb_build_object('url', 'https://a.example/linked', 'normalized_url', 'https://a.example/linked',
    'url_hash', pg_temp.hash('https://a.example/linked'), 'source', 'link', 'depth', 1),
  jsonb_build_object('url', 'https://a.example/listed', 'normalized_url', 'https://a.example/listed',
    'url_hash', pg_temp.hash('https://a.example/listed'), 'source', 'sitemap', 'depth', 1),
  jsonb_build_object('url', 'https://a.example/other', 'normalized_url', 'https://a.example/other',
    'url_hash', pg_temp.hash('https://a.example/other'), 'source', 'link', 'depth', 1))), 3, 'three URLs enqueued');
SELECT is(public.record_sitemap_membership(current_setting('test.run')::uuid, jsonb_build_array(
  pg_temp.hash('https://a.example/'), pg_temp.hash('https://a.example/linked'), pg_temp.hash('https://a.example/listed'),
  pg_temp.hash('https://a.example/listed'), pg_temp.hash('https://a.example/not-in-frontier'))), 3,
  'the seed, a link-first URL and a sitemap URL are marked; duplicates and unknown URLs change nothing');
SELECT is((SELECT string_agg(replace(url, 'https://a.example', '') || ':' || source || ':' || in_sitemap, ',' ORDER BY url)
           FROM public.analysis_crawl_urls WHERE run_id = current_setting('test.run')::uuid),
  '/:seed:true,/linked:link:true,/listed:sitemap:true,/other:link:false', 'first-discovery source is kept beside membership');
SELECT throws_ok(format($$ SELECT public.record_sitemap_membership(%L::uuid, %L::jsonb) $$, current_setting('test.run'),
  (SELECT jsonb_agg(pg_temp.hash('https://a.example/p' || i)) FROM generate_series(1, 1001) AS i)::text),
  '22023', NULL, 'at most 1,000 URL hashes per call');
SELECT throws_ok(format($$ SELECT public.record_sitemap_membership(%L::uuid, '["zz"]'::jsonb) $$, current_setting('test.run')),
  '22023', NULL, 'a malformed hash is rejected');
SELECT lives_ok($$ SELECT public.transition_analysis_run(current_setting('test.run')::uuid, 'running', 'fetching') $$, 'fetching');
SELECT is((SELECT string_agg(replace(url, 'https://a.example', '') || ':' || in_sitemap, ',' ORDER BY url)
           FROM public.claim_crawl_urls(current_setting('test.run')::uuid, 10)),
  '/:true,/linked:true,/listed:true,/other:false', 'claims report confirmed sitemap membership');

-- Findings keep their attribution; FAQ answer truncation survives the save ----------------------------
SELECT set_config('test.p_home', public.save_crawled_page(current_setting('test.run')::uuid,
  pg_temp.url_id(current_setting('test.run')::uuid, 'https://a.example/'), jsonb_build_object('http_status', 200,
    'content_stats', '{"answer_words_capped": [1]}'::jsonb,
    'questions', '[{"source_kind":"heading","question":"Short?","answer_present":true,"answer_words":12,"in_faq_section":true},
                   {"source_kind":"heading","question":"Long?","answer_present":true,"answer_words":3000,"in_faq_section":true}]'::jsonb,
    'findings', jsonb_build_array(pg_temp.finding('metadata.title.missing', 'metadata', 'medium', 'website'),
      pg_temp.finding('availability.access_restricted', 'availability', 'low', 'provider'))), 1, 'attr-1')::text, true);
SELECT is((SELECT string_agg(rule_id || ':' || attribution, ',' ORDER BY rule_id) FROM public.analysis_findings
           WHERE page_id = current_setting('test.p_home')::uuid),
  'availability.access_restricted:provider,metadata.title.missing:website', 'each finding keeps its attribution');
SELECT is((SELECT string_agg(q.question || ':' || q.answer_words || ':' ||
             (p.content_stats -> 'answer_words_capped' @> to_jsonb(q.position))::text, ',' ORDER BY q.position)
           FROM public.analysis_page_questions q JOIN public.analysis_pages p ON p.id = q.page_id
           WHERE q.page_id = current_setting('test.p_home')::uuid),
  'Short?:12:false,Long?:3000:true', 'answer truncation round-trips: capped positions match stored question positions');
SELECT throws_ok(format($$ SELECT public.save_crawled_page(%L::uuid, %L::uuid, %L::jsonb, 1, 'attr-x') $$,
  current_setting('test.run'), pg_temp.url_id(current_setting('test.run')::uuid, 'https://a.example/other'),
  jsonb_build_object('http_status', 200, 'findings', jsonb_build_array(pg_temp.finding('x.y', 'metadata', 'low', 'customer')))::text),
  '23514', NULL, 'an unknown attribution is rejected');

-- Failed pages carry their attribution -------------------------------------------------------------
SELECT is(public.complete_crawl_url(current_setting('test.run')::uuid, pg_temp.url_id(current_setting('test.run')::uuid, 'https://a.example/linked'),
  'failed', 'FIRECRAWL_SCRAPE_FAILED', jsonb_build_object('failure_attribution', 'provider',
    'findings', jsonb_build_array(pg_temp.finding('availability.fetch_failed', 'availability', 'low', 'provider')))), 'failed',
  'a provider failure ends the URL');
SELECT is(public.complete_crawl_url(current_setting('test.run')::uuid, pg_temp.url_id(current_setting('test.run')::uuid, 'https://a.example/listed'),
  'failed', 'REDIRECTED_OFF_SITE', jsonb_build_object('failure_attribution', 'crawler_policy',
    'findings', jsonb_build_array(pg_temp.finding('availability.fetch_failed', 'availability', 'low', 'crawler_policy')))), 'failed',
  'an off-site redirect ends the URL');
SELECT is((SELECT string_agg(replace(url, 'https://a.example', '') || ':' || failure_attribution, ',' ORDER BY url)
           FROM public.analysis_pages WHERE run_id = current_setting('test.run')::uuid AND fetch_status = 'failed'),
  '/linked:provider,/listed:crawler_policy', 'failed pages record who the failure is attributed to');
SELECT throws_ok(format($$ SELECT public.complete_crawl_url(%L::uuid, %L::uuid, 'failed', 'X', '{"failure_attribution":"customer"}'::jsonb) $$,
  current_setting('test.run'), pg_temp.url_id(current_setting('test.run')::uuid, 'https://a.example/other')),
  '23514', NULL, 'an unknown failure attribution is rejected');

-- A lease that expires after its last attempt is a skip without result, not a page failure ----------
UPDATE public.analysis_crawl_urls SET attempts = 3, lease_until = now() - interval '1 minute'
WHERE run_id = current_setting('test.run')::uuid AND url = 'https://a.example/other';
SELECT is(public.release_expired_crawl_leases(current_setting('test.run')::uuid), 1, 'the expired lease is released');
SELECT is((SELECT status || ':' || skip_reason || ':' || last_error_code FROM public.analysis_crawl_urls
           WHERE run_id = current_setting('test.run')::uuid AND url = 'https://a.example/other'),
  'skipped:lease_expired:LEASE_EXPIRED', 'it is recorded as skipped with its reason, so failed always means a failed page row');

-- Summary: website issues and analysis limitations are counted separately --------------------------
SELECT lives_ok($$ SELECT public.transition_analysis_run(current_setting('test.run')::uuid, 'running', 'verifying_links') $$, 'verifying');
SELECT lives_ok($$ SELECT public.transition_analysis_run(current_setting('test.run')::uuid, 'running', 'aggregating') $$, 'aggregating');
SELECT lives_ok($$ SELECT public.write_run_summary(current_setting('test.run')::uuid) $$, 'summary written');
SELECT is((SELECT jsonb_build_object('total', findings_total, 'pages', pages_with_findings, 'severity', findings_by_severity,
             'category', findings_by_category, 'limitations', limitations_total, 'by_attribution', findings_by_attribution,
             'failed_by_attribution', pages_failed_by_attribution)
           FROM public.analysis_run_summaries WHERE run_id = current_setting('test.run')::uuid),
  '{"total": 1, "pages": 1, "severity": {"medium": 1}, "category": {"metadata": 1}, "limitations": 3,
    "by_attribution": {"website": 1, "provider": 2, "crawler_policy": 1},
    "failed_by_attribution": {"provider": 1, "crawler_policy": 1}}'::jsonb,
  'health metrics count website findings only; provider and crawler limitations are counted on their own');
SELECT is((SELECT jsonb_build_object('done', r.pages_done, 'total', r.pages_total, 'rows', (SELECT count(*) FROM public.analysis_pages p WHERE p.run_id = r.id),
             'summary', s.pages_fetched + s.pages_failed)
           FROM public.analysis_runs r JOIN public.analysis_run_summaries s ON s.run_id = r.id WHERE r.id = current_setting('test.run')::uuid),
  '{"done": 3, "total": 3, "rows": 3, "summary": 3}'::jsonb, 'progress, page rows, run total and summary agree');

-- Tenancy and service-role-only writes -------------------------------------------------------------
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"clerk_attr_b","role":"authenticated"}', true);
SELECT is((SELECT count(*)::integer FROM public.analysis_run_summaries WHERE organization_id = current_setting('test.org_a')::uuid), 0,
  'organization B cannot read A summaries');
SELECT is((SELECT count(*)::integer FROM public.analysis_crawl_urls WHERE organization_id = current_setting('test.org_a')::uuid), 0,
  'organization B cannot read A sitemap membership');
SELECT throws_ok($$ SELECT public.record_sitemap_membership(current_setting('test.run')::uuid, '[]'::jsonb) $$,
  '42501', NULL, 'browser roles cannot record sitemap membership');

SELECT * FROM finish();
ROLLBACK;
