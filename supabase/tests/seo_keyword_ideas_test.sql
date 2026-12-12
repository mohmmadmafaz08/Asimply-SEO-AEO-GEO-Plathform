BEGIN;
-- Keyword ideas (seo-v3): written only by seo_store_insights, replaced by every generation, readable by members of the
-- organization only, always linked to a page exactly when something covers the phrase.
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET search_path = public, extensions;
SELECT plan(18);

INSERT INTO public.organizations (name, company_type, created_by) VALUES ('Ideas A', 'Startup/SaaS', 'clerk_ideas_a') RETURNING set_config('test.org', id::text, true);
INSERT INTO public.organizations (name, company_type, created_by) VALUES ('Ideas B', 'Startup/SaaS', 'clerk_ideas_b') RETURNING set_config('test.org_b', id::text, true);
INSERT INTO public.organization_members (organization_id, user_id, role) VALUES
  (current_setting('test.org')::uuid, 'clerk_ideas_a', 'owner'), (current_setting('test.org_b')::uuid, 'clerk_ideas_b', 'owner')
ON CONFLICT DO NOTHING;
INSERT INTO public.projects (organization_id, name, domain, normalized_url, verification_method)
VALUES (current_setting('test.org')::uuid, 'Ideas', 'ideas.example', 'https://ideas.example/', 'dns_txt') RETURNING set_config('test.project', id::text, true);
INSERT INTO public.analysis_runs (project_id, organization_id, requested_by, scope, page_limit, status, stage, finished_at, engine_version)
VALUES (current_setting('test.project')::uuid, current_setting('test.org')::uuid, 'clerk_ideas_a', 'site', 10, 'succeeded', 'completed', now(), 'v2')
RETURNING set_config('test.run', id::text, true);
INSERT INTO public.analysis_pages (run_id, project_id, organization_id, url, normalized_url, url_hash, fetch_status, http_status, title, word_count, depth, source, indexability)
VALUES (current_setting('test.run')::uuid, current_setting('test.project')::uuid, current_setting('test.org')::uuid, 'https://ideas.example/', 'https://ideas.example/',
  sha256('https://ideas.example/'::bytea), 'fetched', 200, 'Web development', 300, 0, 'seed', 'indexable')
RETURNING set_config('test.page', id::text, true);

CREATE FUNCTION pg_temp.payload(ideas jsonb) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('engine_version', 'seo-v3', 'classifier_version', 'intent-v1', 'extractor_version', 'content-v2', 'ideas_version', 'ideas-v1',
    'audit_run_id', current_setting('test.run'), 'search_console_included', false, 'candidates', '[]'::jsonb, 'recommendations', '[]'::jsonb,
    'intents', '[{"keyword":"web development in india","intent":"transactional","signals":[]}]'::jsonb) || coalesce(jsonb_build_object('keyword_ideas', ideas), '{}')
$$;
CREATE FUNCTION pg_temp.idea(phrase text, coverage text, page text) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('phrase', phrase, 'cluster', 'Web Development', 'kind', 'service', 'coverage', coverage, 'target_page_id', page, 'missing_terms', '[]'::jsonb)
$$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA pg_temp TO PUBLIC;

SELECT lives_ok($$SELECT public.seo_store_insights(current_setting('test.project')::uuid, pg_temp.payload(jsonb_build_array(
  pg_temp.idea('web development', 'covered', current_setting('test.page')), pg_temp.idea('web development in india', 'none', NULL))))$$, 'a generation stores its ideas');
SELECT is((SELECT count(*)::integer FROM public.seo_keyword_ideas WHERE project_id = current_setting('test.project')::uuid), 2, 'both ideas are stored');
SELECT throws_ok($$SELECT public.seo_store_insights(current_setting('test.project')::uuid, pg_temp.payload(jsonb_build_array(pg_temp.idea('x y', 'covered', NULL))))$$,
  '23514', NULL, 'a covered idea must name its page');
SELECT throws_ok($$SELECT public.seo_store_insights(current_setting('test.project')::uuid, pg_temp.payload(jsonb_build_array(pg_temp.idea('x y', 'ranked', NULL))))$$,
  '23514', NULL, 'unknown coverage is refused');
SELECT throws_ok($$SELECT public.seo_store_insights(current_setting('test.project')::uuid, pg_temp.payload((SELECT jsonb_agg(pg_temp.idea('phrase ' || n, 'none', NULL)) FROM generate_series(1, 101) n)))$$,
  '22023', NULL, 'more than 100 ideas are refused');
SELECT is((SELECT count(*)::integer FROM public.seo_keyword_ideas WHERE project_id = current_setting('test.project')::uuid), 2, 'a refused generation changes nothing');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"clerk_ideas_a","role":"authenticated"}', true);
SELECT set_config('test.read', public.seo_keyword_ideas(current_setting('test.project')::uuid)::text, true);
SELECT is(jsonb_array_length(current_setting('test.read')::jsonb -> 'items'), 2, 'a member reads the ideas');
SELECT is(current_setting('test.read')::jsonb #>> '{items,0,page,url}', 'https://ideas.example/', 'the page is the masked display address');
SELECT is(current_setting('test.read')::jsonb #>> '{items,1,page}', NULL, 'an uncovered idea has no page');
SELECT is(current_setting('test.read')::jsonb #>> '{items,1,intent}', 'transactional', 'the inferred intent is joined');
SELECT is(current_setting('test.read')::jsonb #>> '{items,0,observed_in_search_console}', 'false', 'no idea is called a measured query');
SELECT throws_ok($$INSERT INTO public.seo_keyword_ideas (project_id) VALUES (current_setting('test.project')::uuid)$$, '42501', NULL, 'members cannot insert ideas');
SELECT throws_ok($$DELETE FROM public.seo_keyword_ideas$$, '42501', NULL, 'members cannot delete ideas');
SELECT set_config('request.jwt.claims', '{"sub":"clerk_ideas_b","role":"authenticated"}', true);
SELECT is(public.seo_keyword_ideas(current_setting('test.project')::uuid) ->> 'status', 'not_found', 'another organization gets not found');
SELECT is((SELECT count(*)::integer FROM public.seo_keyword_ideas), 0, 'another organization reads no row');
RESET ROLE;
SET LOCAL ROLE anon;
SELECT throws_ok($$SELECT public.seo_keyword_ideas(current_setting('test.project')::uuid)$$, '42501', NULL, 'anon cannot execute the read');
RESET ROLE;

SELECT lives_ok($$SELECT public.seo_store_insights(current_setting('test.project')::uuid, pg_temp.payload(NULL) - 'keyword_ideas')$$, 'a payload without ideas (seo-v2) still works');
SELECT is((SELECT count(*)::integer FROM public.seo_keyword_ideas WHERE project_id = current_setting('test.project')::uuid), 0, 'ideas are replaced as a whole');
SELECT * FROM finish();
ROLLBACK;
