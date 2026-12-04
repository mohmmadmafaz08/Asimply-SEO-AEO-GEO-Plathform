BEGIN;

SELECT plan(26);

-- Two organizations, each with one verified project that has business context.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"clerk_analysis_a","role":"authenticated"}', true);
SELECT set_config('test.org_a', public.create_organization('Analysis Org A', 'SMB')::text, true);
WITH p AS (
  INSERT INTO public.projects (organization_id, name, domain, normalized_url, verification_method)
  VALUES (current_setting('test.org_a')::uuid, 'Site A', 'a.example', 'https://a.example', 'html_meta')
  RETURNING id
) SELECT set_config('test.project_a', (SELECT id::text FROM p), true);

SELECT set_config('request.jwt.claims', '{"sub":"clerk_analysis_b","role":"authenticated"}', true);
SELECT set_config('test.org_b', public.create_organization('Analysis Org B', 'Agency')::text, true);
WITH p AS (
  INSERT INTO public.projects (organization_id, name, domain, normalized_url, verification_method)
  VALUES (current_setting('test.org_b')::uuid, 'Site B', 'b.example', 'https://b.example', 'html_meta')
  RETURNING id
) SELECT set_config('test.project_b', (SELECT id::text FROM p), true);

SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
UPDATE public.projects SET verification_status = 'verified', verified_at = now()
WHERE id IN (current_setting('test.project_a')::uuid, current_setting('test.project_b')::uuid);
INSERT INTO public.business_contexts (project_id, industry, target_locations, products_services, target_audience, competitor_urls)
VALUES
  (current_setting('test.project_a')::uuid, 'Software', ARRAY['India'], ARRAY['Apps'], 'Founders', ARRAY[]::text[]),
  (current_setting('test.project_b')::uuid, 'Software', ARRAY['India'], ARRAY['Apps'], 'Founders', ARRAY[]::text[]);
INSERT INTO public.organization_members (organization_id, user_id, role)
VALUES (current_setting('test.org_a')::uuid, 'clerk_analysis_viewer', 'viewer');

-- Creating runs ----------------------------------------------------------------
SELECT set_config('test.run_a',
  public.create_analysis_run(current_setting('test.project_a')::uuid, 'clerk_analysis_a') ->> 'run_id', true);
SELECT set_config('test.run_b',
  public.create_analysis_run(current_setting('test.project_b')::uuid, 'clerk_analysis_b') ->> 'run_id', true);

SELECT is(
  (public.create_analysis_run(current_setting('test.project_a')::uuid, 'clerk_analysis_a') ->> 'run_id'),
  current_setting('test.run_a'),
  'starting again while a run is active returns the active run'
);
SELECT is(
  (SELECT count(*)::integer FROM public.analysis_dispatch_outbox WHERE run_id = current_setting('test.run_a')::uuid),
  1,
  'a run is created together with exactly one outbox row'
);
SELECT is(
  (SELECT event_id FROM public.analysis_dispatch_outbox WHERE run_id = current_setting('test.run_a')::uuid),
  'analysis-run-' || current_setting('test.run_a'),
  'the outbox uses a stable event ID derived from the run'
);
SELECT throws_ok(
  $$ SELECT public.create_analysis_run(current_setting('test.project_a')::uuid, 'clerk_analysis_b') $$,
  '42501', NULL, 'a member of another organization cannot start a run'
);
SELECT throws_ok(
  $$ SELECT public.create_analysis_run(current_setting('test.project_a')::uuid, 'clerk_analysis_viewer') $$,
  '42501', NULL, 'a viewer cannot start a run'
);
SELECT throws_ok(
  $$ INSERT INTO public.analysis_runs (project_id, organization_id, requested_by)
     VALUES (current_setting('test.project_a')::uuid, current_setting('test.org_a')::uuid, 'x') $$,
  '23505', NULL, 'a second active run for the same project is rejected'
);
SELECT throws_ok(
  $$ INSERT INTO public.analysis_runs (project_id, organization_id, requested_by, status, stage, error_code, finished_at)
     VALUES (current_setting('test.project_a')::uuid, current_setting('test.org_b')::uuid, 'x',
             'failed', 'failed', 'TEST', now()) $$,
  '23503', NULL, 'a run cannot pair a project with another organization'
);

-- State machine -----------------------------------------------------------------
SELECT throws_ok(
  $$ SELECT public.transition_analysis_run(current_setting('test.run_a')::uuid, 'succeeded', 'completed') $$,
  'AT001', NULL, 'a run cannot skip from queued to succeeded'
);
SELECT lives_ok(
  $$ SELECT public.transition_analysis_run(current_setting('test.run_a')::uuid, 'running', 'fetching') $$,
  'queued -> running/fetching is allowed'
);
SELECT lives_ok(
  $$ SELECT public.transition_analysis_run(current_setting('test.run_a')::uuid, 'running', 'fetching') $$,
  'repeating the same transition is a safe no-op'
);

-- Pages and findings ------------------------------------------------------------
SELECT set_config('test.page_a', public.save_analysis_page(
  current_setting('test.run_a')::uuid, 'https://a.example/',
  '{"http_status":200,"title":"A","headings":[{"level":1,"text":"A"}],"internal_link_count":3}'::jsonb,
  NULL, 'usage-a-1')::text, true);
SELECT is(
  public.save_analysis_page(current_setting('test.run_a')::uuid, 'https://a.example/', '{}'::jsonb, NULL, 'usage-a-1'),
  current_setting('test.page_a')::uuid,
  'saving the same page again returns the existing page'
);
SELECT is(
  (SELECT count(*)::integer FROM public.provider_usage WHERE run_id = current_setting('test.run_a')::uuid),
  1, 'a retried save does not record provider usage twice'
);
SELECT is(
  (SELECT credits_used FROM public.provider_usage WHERE idempotency_key = 'usage-a-1'),
  NULL::numeric, 'credits stay NULL when the provider did not report them'
);
SELECT is(public.replace_analysis_findings(current_setting('test.run_a')::uuid, current_setting('test.page_a')::uuid,
  '[{"rule_id":"meta.description.missing","rule_version":1,"category":"metadata","severity":"medium","title":"t","description":"d","recommendation":"r"}]'::jsonb),
  1, 'findings are saved');
SELECT is(public.replace_analysis_findings(current_setting('test.run_a')::uuid, current_setting('test.page_a')::uuid,
  '[{"rule_id":"meta.description.missing","rule_version":1,"category":"metadata","severity":"medium","title":"t","description":"d","recommendation":"r"}]'::jsonb),
  1, 'replacing findings again does not duplicate them');
SELECT throws_ok(
  $$ INSERT INTO public.analysis_pages (run_id, project_id, organization_id, url)
     VALUES (current_setting('test.run_a')::uuid, current_setting('test.project_b')::uuid,
             current_setting('test.org_b')::uuid, 'https://b.example/') $$,
  '23503', NULL, 'a page cannot attach to a run of another tenant'
);
SELECT throws_ok(
  $$ INSERT INTO public.analysis_findings (run_id, page_id, project_id, organization_id, rule_id, rule_version,
       category, severity, title, description, recommendation)
     VALUES (current_setting('test.run_b')::uuid, current_setting('test.page_a')::uuid,
             current_setting('test.project_b')::uuid, current_setting('test.org_b')::uuid,
             'x', 1, 'links', 'low', 't', 'd', 'r') $$,
  '23503', NULL, 'a finding cannot attach a page from another run or tenant'
);

-- Limits --------------------------------------------------------------------------
INSERT INTO public.organization_usage_limits (organization_id, max_analysis_runs_per_day)
VALUES (current_setting('test.org_b')::uuid, 1);
SELECT lives_ok(
  $$ SELECT public.transition_analysis_run(current_setting('test.run_b')::uuid, 'failed', 'failed', 'TEST_FAILURE', 'test') $$,
  'any active run can fail'
);
SELECT throws_ok(
  $$ SELECT public.create_analysis_run(current_setting('test.project_b')::uuid, 'clerk_analysis_b') $$,
  'AL001', NULL, 'the per-organization daily run limit is enforced on the server'
);

-- Tenant-scoped reads and no browser writes ---------------------------------------
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"clerk_analysis_a","role":"authenticated"}', true);
SELECT is((SELECT count(*)::integer FROM public.analysis_runs), 1, 'a member reads only their organization runs');
SELECT is((SELECT count(*)::integer FROM public.analysis_pages), 1, 'a member reads only their organization pages');
SELECT is((SELECT count(*)::integer FROM public.analysis_findings), 1, 'a member reads only their organization findings');
SELECT throws_ok($$ SELECT count(*) FROM public.provider_usage $$, '42501', NULL,
  'browser roles cannot read provider usage rows (M4.6.1: provider identifiers stay server-side)');
SELECT throws_ok(
  $$ SELECT count(*) FROM public.analysis_dispatch_outbox $$,
  '42501', NULL, 'browser roles cannot read the dispatch outbox'
);
SELECT throws_ok(
  $$ UPDATE public.analysis_runs SET status = 'succeeded' WHERE id = current_setting('test.run_a')::uuid $$,
  '42501', NULL, 'browser roles cannot update runs'
);
SELECT throws_ok(
  $$ SELECT public.create_analysis_run(current_setting('test.project_a')::uuid, 'clerk_analysis_a') $$,
  '42501', NULL, 'browser roles cannot call backend analysis functions'
);

SELECT * FROM finish();
ROLLBACK;
