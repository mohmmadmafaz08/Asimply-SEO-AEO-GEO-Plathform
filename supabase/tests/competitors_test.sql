BEGIN;

SELECT * FROM no_plan();

-- M9: competitor management, analysis runs, snapshots, comparisons, decisions and changes. Writers are service_role
-- only and re-check the role; limits hold in SQL; a stale or ended job stores nothing; a registered competitor never
-- verifies a website; members read masked values of their own organization only. Every service_role assertion filters by
-- this test's own projects (real development data lives beside it).

CREATE FUNCTION pg_temp.errcode(p_sql text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE p_sql;
  RETURN 'none';
EXCEPTION WHEN others THEN
  RETURN SQLSTATE;
END;
$$;
CREATE FUNCTION pg_temp.snap(p_domain text, p_at timestamptz, p_title text, p_outcome text DEFAULT 'ok') RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('crawler_version', 'competitor-v2', 'domain', p_domain, 'stop_reason', 'completed', 'finished_at', p_at,
    'homepage_url', 'https://' || p_domain || '/?session=secret123', 'sitemap', jsonb_build_object('listed', jsonb_build_array('https://' || p_domain || '/p?token=abc')),
    'robots', jsonb_build_object('status', 'found'),
    'pages', jsonb_build_array(jsonb_build_object('url', 'https://' || p_domain || '/?session=secret123', 'outcome', p_outcome, 'title', p_title)));
$$;
CREATE FUNCTION pg_temp.opp(p_key text, p_priority text DEFAULT 'high') RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('key', p_key, 'title', 'Create a page', 'priority', p_priority, 'project_page', 'https://c.example/a?token=abc');
$$;
CREATE FUNCTION pg_temp.add(p_domain text, p_actor text) RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.competitor_add(current_setting('test.project')::uuid, jsonb_build_object('domain', p_domain, 'host', p_domain, 'source', 'manual'), p_actor);
$$;
DO $$
DECLARE fn regprocedure;
BEGIN
  FOR fn IN SELECT p.oid::regprocedure FROM pg_proc p WHERE p.pronamespace = pg_my_temp_schema() LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role, authenticated, anon', fn);
  END LOOP;
END $$;

-- Tenants: A (owner, editor, viewer), B (owner) ------------------------------------------------------------------------
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"clerk_c_a","role":"authenticated"}', true);
SELECT set_config('test.org', public.create_organization('Competitor Org', 'Agency')::text, true);
WITH p AS (INSERT INTO public.projects (organization_id, name, domain, normalized_url, verification_method)
  VALUES (current_setting('test.org')::uuid, 'Site C', 'c.example', 'https://c.example/', 'html_meta') RETURNING id)
SELECT set_config('test.project', (SELECT id::text FROM p), true);
SELECT set_config('request.jwt.claims', '{"sub":"clerk_c_b","role":"authenticated"}', true);
SELECT set_config('test.org_b', public.create_organization('Other Competitor Org', 'SMB')::text, true);
WITH p AS (INSERT INTO public.projects (organization_id, name, domain, normalized_url, verification_method)
  VALUES (current_setting('test.org_b')::uuid, 'Site D', 'd.example', 'https://d.example/', 'html_meta') RETURNING id)
SELECT set_config('test.project_b', (SELECT id::text FROM p), true);
RESET ROLE;
INSERT INTO public.organization_members (organization_id, user_id, role) VALUES
  (current_setting('test.org')::uuid, 'clerk_c_v', 'viewer'), (current_setting('test.org')::uuid, 'clerk_c_e', 'editor');

-- Writers are service_role only ------------------------------------------------------------------------------------------
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"clerk_c_a","role":"authenticated"}', true);
SELECT is(pg_temp.errcode(format('SELECT public.competitor_add(%L, %L, %L)', current_setting('test.project'), '{}', 'clerk_c_a')), '42501', 'members cannot call the writer');
SELECT is(pg_temp.errcode(format('SELECT public.competitor_run_create(%L, %L, false, %L)', current_setting('test.project'), 'manual', 'clerk_c_a')), '42501', 'members cannot create runs');
SELECT is(pg_temp.errcode(format('SELECT public.competitor_inputs(%L)', current_setting('test.project'))), '42501', 'members cannot read raw inputs');
SELECT is(pg_temp.errcode('INSERT INTO public.competitors (project_id) VALUES (gen_random_uuid())'), '42501', 'members cannot insert competitors');
SELECT is(pg_temp.errcode('UPDATE public.competitor_changes SET status = ''reviewed'''), '42501', 'members cannot change review state directly');
SELECT is(pg_temp.errcode('SELECT snapshot FROM public.competitor_snapshots'), '42501', 'the original snapshot is not readable');
SELECT is(pg_temp.errcode('SELECT result FROM public.competitor_reports'), '42501', 'the original report is not readable');
SELECT is(pg_temp.errcode('SELECT item FROM public.competitor_opportunities'), '42501', 'the original opportunity is not readable');
RESET ROLE;

-- Management: roles, duplicates, own website, limit --------------------------------------------------------------------
SET LOCAL ROLE service_role;
SELECT is(pg_temp.errcode('SELECT pg_temp.add(''one.example'', ''clerk_c_v'')'), 'MS001', 'a viewer cannot add a competitor');
SELECT is(pg_temp.errcode('SELECT pg_temp.add(''one.example'', ''clerk_c_b'')'), 'MS001', 'a member of another organization cannot add one');
SELECT set_config('test.c1', pg_temp.add('one.example', 'clerk_c_e') ->> 'id', true);
SELECT is(pg_temp.errcode('SELECT pg_temp.add(''one.example'', ''clerk_c_a'')'), 'CP002', 'a duplicate is refused');
SELECT is(pg_temp.errcode('SELECT pg_temp.add(''c.example'', ''clerk_c_a'')'), 'CP003', 'the own website is refused');
SELECT is(pg_temp.errcode('SELECT pg_temp.add(''blog.c.example'', ''clerk_c_a'')'), 'CP003', 'a subdomain of the own website is refused');
SELECT is(pg_temp.errcode('SELECT pg_temp.add(''two'', ''clerk_c_a'')'), '23514', 'a name without a public suffix is refused');
SELECT set_config('test.c2', pg_temp.add('two.example', 'clerk_c_a') ->> 'id', true);
SELECT pg_temp.add(d, 'clerk_c_a') FROM unnest(ARRAY['three.example', 'four.example', 'five.example']) AS d;
SELECT is(pg_temp.errcode('SELECT pg_temp.add(''six.example'', ''clerk_c_a'')'), 'CP001', 'the sixth competitor is refused');
SELECT is(pg_temp.errcode(format('SELECT public.competitor_update(%L, %L, %L, %L)', current_setting('test.project'), current_setting('test.c1'), '{"relevance":"great"}', 'clerk_c_a')),
  '23514', 'an unknown relevance is refused');
SELECT public.competitor_update(current_setting('test.project')::uuid, current_setting('test.c1')::uuid, '{"name":" One ","relevance":"high","note":"Main rival","domain":"evil.example"}', 'clerk_c_e');
SELECT is((SELECT name || '|' || relevance || '|' || note || '|' || domain FROM public.competitors WHERE id = current_setting('test.c1')::uuid), 'One|high|Main rival|one.example',
  'details are updated; the domain cannot be changed');
SELECT is(pg_temp.errcode(format('SELECT public.competitor_update(%L, %L, %L, %L)', current_setting('test.project_b'), current_setting('test.c1'), '{"note":"x"}', 'clerk_c_b')),
  'P0002', 'another organization cannot edit it');
SELECT is(pg_temp.errcode(format('SELECT public.competitor_remove(%L, %L, %L)', current_setting('test.project_b'), current_setting('test.c1'), 'clerk_c_b')),
  'P0002', 'nor remove it');

-- Runs: verification, one active, spacing, daily limit --------------------------------------------------------------------
SELECT is(pg_temp.errcode(format('SELECT public.competitor_run_create(%L, %L, false, %L)', current_setting('test.project'), 'manual', 'clerk_c_a')), 'CP004',
  'an unverified project analyses nothing: registering a competitor grants no permission');
SELECT is((SELECT verification_status FROM public.projects WHERE id = current_setting('test.project')::uuid), 'pending', 'adding competitors verifies nothing');
RESET ROLE;
SET LOCAL ROLE service_role;
UPDATE public.projects SET verification_status = 'verified', verified_at = now() WHERE id IN (current_setting('test.project')::uuid, current_setting('test.project_b')::uuid);
SELECT is(pg_temp.errcode(format('SELECT public.competitor_run_create(%L, %L, false, %L)', current_setting('test.project_b'), 'manual', 'clerk_c_b')), 'CP005', 'a run needs a competitor');
SELECT is(pg_temp.errcode(format('SELECT public.competitor_run_create(%L, %L, false, %L)', current_setting('test.project'), 'manual', 'clerk_c_v')), 'MS001', 'a viewer cannot start a run');
SELECT set_config('test.run', public.competitor_run_create(current_setting('test.project')::uuid, 'manual', false, 'clerk_c_a') ->> 'id', true);
SELECT is(public.competitor_run_create(current_setting('test.project')::uuid, 'manual', false, 'clerk_c_e'), jsonb_build_object('id', current_setting('test.run'), 'created', false),
  'a second request returns the active run');
SELECT is(pg_temp.errcode(format('SELECT public.competitor_snapshot_store(%L, null, %L, %L, %L)', current_setting('test.run'), pg_temp.snap('c.example', now(), 'Own'), '{}', '[]')), 'CP008',
  'a queued run stores nothing');
SELECT is(jsonb_array_length(public.competitor_run_start(current_setting('test.run')::uuid) -> 'sites'), 6, 'the run reads the own site and five competitors');

-- Snapshots: own domain check, idempotent, masked -------------------------------------------------------------------------
SELECT is(pg_temp.errcode(format('SELECT public.competitor_snapshot_store(%L, %L, %L, %L, %L)', current_setting('test.run'), current_setting('test.c1'),
  pg_temp.snap('other.example', now(), 'X'), '{}', '[]')), '22023', 'a snapshot of another domain is refused');
SELECT is(public.competitor_snapshot_store(current_setting('test.run')::uuid, NULL, pg_temp.snap('c.example', now() - interval '20 hours', 'Own'), '{}', '[]'), '{"stored":true,"usable":true}'::jsonb, 'own site stored');
SELECT is(public.competitor_snapshot_store(current_setting('test.run')::uuid, current_setting('test.c1')::uuid, pg_temp.snap('one.example', now() - interval '20 hours', 'One'), '{}',
  '[{"fingerprint":"0000000000000001","kind":"title","page_url":null,"before":"a","after":"b","summary":"s"}]'), '{"stored":true,"usable":true}'::jsonb, 'competitor stored');
SELECT is((SELECT count(*)::integer FROM public.competitor_changes WHERE project_id = current_setting('test.project')::uuid), 0, 'a first reading has no earlier one: no change is stored');
SELECT is(public.competitor_snapshot_store(current_setting('test.run')::uuid, current_setting('test.c1')::uuid, pg_temp.snap('one.example', now(), 'Again'), '{}', '[]') ->> 'stored', 'false',
  'a repeated job stores nothing twice');
SELECT public.competitor_snapshot_store(current_setting('test.run')::uuid, current_setting('test.c2')::uuid, pg_temp.snap('two.example', now() - interval '20 hours', NULL, 'robots_disallowed'), '{}', '[]');
SELECT is(public.competitor_run_finish(current_setting('test.run')::uuid, 0, NULL) ->> 'status', 'partial', 'sites that were not read make the run partial');
SELECT is(pg_temp.errcode(format('SELECT public.competitor_snapshot_store(%L, %L, %L, %L, %L)', current_setting('test.run'), current_setting('test.c1'),
  pg_temp.snap('one.example', now(), 'Late'), '{}', '[]')), 'CP008', 'a job that finishes after the run ended stores nothing');
SELECT is(pg_temp.errcode(format('SELECT public.competitor_run_create(%L, %L, true, %L)', current_setting('test.project'), 'manual', 'clerk_c_a')), 'CP006', 'runs are spaced');

-- Second run: changes, reuse ------------------------------------------------------------------------------------------------
UPDATE public.competitor_runs SET created_at = now() - interval '19 hours' WHERE id = current_setting('test.run')::uuid;
SELECT set_config('test.run2', public.competitor_run_create(current_setting('test.project')::uuid, 'scheduled', false, NULL) ->> 'id', true);
SELECT is((SELECT count(*)::integer FROM jsonb_array_elements(public.competitor_run_start(current_setting('test.run2')::uuid) -> 'sites') AS s WHERE (s ->> 'reuse')::boolean), 0,
  'readings older than 12 hours are not reused');
SELECT is(public.competitor_previous_snapshot(current_setting('test.run2')::uuid, current_setting('test.c1')::uuid) #>> '{pages,0,title}', 'One', 'the previous reading is the base of the comparison');
SELECT public.competitor_snapshot_store(current_setting('test.run2')::uuid, current_setting('test.c1')::uuid, pg_temp.snap('one.example', now(), 'One new'), '{"compared":1}',
  '[{"fingerprint":"0000000000000001","kind":"title","page_url":"https://one.example/?session=secret123","before":"One","after":"One new","summary":"The page title changed."}]');
SELECT is((SELECT count(*)::integer FROM public.competitor_changes WHERE project_id = current_setting('test.project')::uuid AND status = 'new' AND observed_from < observed_to), 1, 'the change is stored with its window');
SELECT is(public.competitor_run_finish(current_setting('test.run2')::uuid, 0, 'CRAWL_FAILED') ->> 'status', 'failed', 'a failed run is marked failed');
SELECT is(public.competitor_run_finish(current_setting('test.run2')::uuid, 0, NULL) ->> 'status', 'failed', 'ending it again changes nothing');

-- Daily limit ------------------------------------------------------------------------------------------------------------------
UPDATE public.competitor_runs SET created_at = now() - interval '2 hours' WHERE id = current_setting('test.run2')::uuid;
INSERT INTO public.competitor_runs (project_id, organization_id, trigger, status, finished_at, created_at)
  SELECT current_setting('test.project')::uuid, current_setting('test.org')::uuid, 'manual', 'failed', now(), now() - interval '3 hours' FROM generate_series(1, 4);
SELECT is(pg_temp.errcode(format('SELECT public.competitor_run_create(%L, %L, false, %L)', current_setting('test.project'), 'manual', 'clerk_c_a')), 'CP007', 'at most six runs in 24 hours');

-- Schedule and stale runs --------------------------------------------------------------------------------------------------------
SELECT is((SELECT count(*)::integer FROM public.competitor_due(20) AS d WHERE d.project_id = current_setting('test.project')::uuid), 0, 'scheduled refreshes are off by default');
SELECT public.competitor_settings_save(current_setting('test.project')::uuid, 'weekly', 'clerk_c_a');
SELECT is((SELECT count(*)::integer FROM public.competitor_due(20) AS d WHERE d.project_id = current_setting('test.project')::uuid), 0, 'not due within the interval');
UPDATE public.competitor_runs SET created_at = now() - interval '8 days', finished_at = now() - interval '8 days' WHERE project_id = current_setting('test.project')::uuid;
SELECT is((SELECT count(*)::integer FROM public.competitor_due(20) AS d WHERE d.project_id = current_setting('test.project')::uuid), 1, 'due after the interval');
SELECT is(pg_temp.errcode(format('SELECT public.competitor_settings_save(%L, %L, %L)', current_setting('test.project'), 'hourly', 'clerk_c_a')), '23514', 'only conservative schedules exist');
SELECT set_config('test.run3', public.competitor_run_create(current_setting('test.project')::uuid, 'manual', false, 'clerk_c_a') ->> 'id', true);
SELECT is((SELECT count(*)::integer FROM jsonb_array_elements(public.competitor_run_start(current_setting('test.run3')::uuid) -> 'sites') AS s WHERE (s ->> 'reuse')::boolean), 1,
  'a recent reading is reused');
UPDATE public.competitor_runs SET created_at = now() - interval '2 hours' WHERE id = current_setting('test.run3')::uuid;
SELECT ok(public.competitor_fail_stale_runs(45) >= 1, 'stale runs are ended');
SELECT is((SELECT status || ':' || error_code FROM public.competitor_runs WHERE id = current_setting('test.run3')::uuid), 'failed:STALE', 'the lost run is failed');

-- Reports: generation, decisions -------------------------------------------------------------------------------------------------
SELECT is(public.competitor_report_store(current_setting('test.project')::uuid, 100, NULL, '{"engine_version":"compete-v1","note":"https://c.example/?token=abc"}',
  jsonb_build_array(pg_temp.opp('service:a'), pg_temp.opp('service:b'), pg_temp.opp('service:c'))) ->> 'stored', 'true', 'a comparison is stored');
SELECT is(public.competitor_report_store(current_setting('test.project')::uuid, 99, NULL, '{"engine_version":"compete-v1"}', '[]') ->> 'stored', 'false', 'an older computation changes nothing');
SELECT is((SELECT count(*)::integer FROM public.competitor_opportunities WHERE project_id = current_setting('test.project')::uuid AND detected), 3, 'and removes no opportunity');
SELECT is(pg_temp.errcode(format('SELECT public.competitor_opportunity_save(%L, %L, %L, null, null, %L)', current_setting('test.project'), 'service:a', 'dismissed', 'clerk_c_v')), 'MS001', 'a viewer decides nothing');
SELECT public.competitor_opportunity_save(current_setting('test.project')::uuid, 'service:a', 'dismissed', NULL, 'Not ours', 'clerk_c_e');
SELECT set_config('test.task', public.seo_task_create(current_setting('test.project')::uuid,
  '{"source":"competitor","source_ref":"service:b","title":"T","action":"A","priority":"high"}', 'clerk_c_a') ->> 'id', true);
SELECT is(public.seo_task_create(current_setting('test.project')::uuid, '{"source":"competitor","source_ref":"service:b","title":"T","action":"A","priority":"high"}', 'clerk_c_a') ->> 'created',
  'false', 'one task per opportunity');
SELECT is(pg_temp.errcode(format('SELECT public.competitor_opportunity_task_created(%L, %L, %L, %L)', current_setting('test.project'), 'service:b', gen_random_uuid(), 'clerk_c_a')), 'P0002', 'the task must exist in the project');
SELECT public.competitor_opportunity_task_created(current_setting('test.project')::uuid, 'service:b', current_setting('test.task')::uuid, 'clerk_c_a');
SELECT is(pg_temp.errcode(format('SELECT public.competitor_opportunity_save(%L, %L, %L, null, null, %L)', current_setting('test.project'), 'service:b', 'dismissed', 'clerk_c_a')), 'RC001', 'a decision cannot hide its task');
SELECT public.competitor_report_store(current_setting('test.project')::uuid, 101, NULL, '{"engine_version":"compete-v1"}', jsonb_build_array(pg_temp.opp('service:d')));
SELECT is((SELECT string_agg(item_key || ':' || status || ':' || detected, ' ' ORDER BY item_key) FROM public.competitor_opportunities WHERE project_id = current_setting('test.project')::uuid),
  'service:a:dismissed:false service:b:task_created:false service:d:open:true', 'decisions outlive the detection; undecided ones do not');
SELECT is((SELECT count(*)::integer FROM public.seo_task_executions WHERE task_id = current_setting('test.task')::uuid), 0, 'a competitor task has no executable change');

-- Reads: masked, own organization only -------------------------------------------------------------------------------------------
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"clerk_c_v","role":"authenticated"}', true);
SELECT is(jsonb_array_length(public.competitor_overview(current_setting('test.project')::uuid) -> 'competitors'), 5, 'a viewer reads the list');
SELECT is((public.competitor_overview(current_setting('test.project')::uuid) ->> 'new_changes')::integer, 1, 'with the count of new changes');
SELECT is(public.competitor_site(current_setting('test.project')::uuid, current_setting('test.c1')::uuid) #>> '{latest,pages,0,url}', 'https://one.example/?session=***', 'page addresses are masked');
SELECT ok(public.competitor_site(current_setting('test.project')::uuid, current_setting('test.c1')::uuid)::text !~ 'secret123|token=abc', 'no original query value is shown');
SELECT is(public.competitor_report(current_setting('test.project')::uuid) #>> '{opportunities,0,project_page}', 'https://c.example/a?token=***', 'opportunities are masked');
SELECT is(jsonb_array_length(public.competitor_change_list(current_setting('test.project')::uuid) -> 'changes'), 1, 'changes are listed');
SELECT is(jsonb_array_length(public.competitor_context(current_setting('test.project')::uuid, current_date - 3, current_date + 1) -> 'changes'), 1, 'changes in a period are context');
SELECT is(jsonb_array_length(public.competitor_context(current_setting('test.project')::uuid, current_date - 60, current_date - 30) -> 'changes'), 0, 'changes outside it are not');
SELECT set_config('request.jwt.claims', '{"sub":"clerk_c_b","role":"authenticated"}', true);
SELECT is(public.competitor_overview(current_setting('test.project')::uuid), '{"status":"not_found"}'::jsonb, 'another organization reads no overview');
SELECT is(public.competitor_report(current_setting('test.project')::uuid), '{"status":"not_found"}'::jsonb, 'nor a report');
SELECT is(public.competitor_site(current_setting('test.project')::uuid, current_setting('test.c1')::uuid), '{"status":"not_found"}'::jsonb, 'nor a competitor');
SELECT is(public.competitor_change_list(current_setting('test.project')::uuid), '{"status":"not_found"}'::jsonb, 'nor changes');
SELECT is(public.competitor_context(current_setting('test.project')::uuid, current_date - 3, current_date), '{"status":"not_found"}'::jsonb, 'nor context');
SELECT is((SELECT count(*)::integer FROM public.competitors WHERE project_id = current_setting('test.project')::uuid)
  + (SELECT count(*)::integer FROM public.competitor_snapshots WHERE project_id = current_setting('test.project')::uuid)
  + (SELECT count(*)::integer FROM public.competitor_runs WHERE project_id = current_setting('test.project')::uuid)
  + (SELECT count(*)::integer FROM public.competitor_opportunities WHERE project_id = current_setting('test.project')::uuid)
  + (SELECT count(*)::integer FROM public.competitor_reports WHERE project_id = current_setting('test.project')::uuid)
  + (SELECT count(*)::integer FROM public.competitor_settings WHERE project_id = current_setting('test.project')::uuid)
  + (SELECT count(*)::integer FROM public.competitor_changes WHERE project_id = current_setting('test.project')::uuid), 0, 'RLS hides every table from another organization');
RESET ROLE;

-- Review and removal ----------------------------------------------------------------------------------------------------------------
SET LOCAL ROLE service_role;
SELECT is(public.competitor_changes_review(current_setting('test.project')::uuid, NULL, true, 'clerk_c_e'), '{"updated":1}'::jsonb, 'changes are marked reviewed');
SELECT is(pg_temp.errcode(format('SELECT public.competitor_changes_review(%L, null, false, %L)', current_setting('test.project'), 'clerk_c_v')), 'MS001', 'a viewer reviews nothing');
SELECT ok(public.competitor_ai_evidence(current_setting('test.project')::uuid)::text !~ 'secret123|token=abc', 'AI evidence is masked');
SELECT public.competitor_remove(current_setting('test.project')::uuid, current_setting('test.c1')::uuid, 'clerk_c_a');
SELECT is((SELECT count(*)::integer FROM public.competitor_snapshots WHERE competitor_id = current_setting('test.c1')::uuid)
  + (SELECT count(*)::integer FROM public.competitor_changes WHERE competitor_id = current_setting('test.c1')::uuid), 0, 'removal deletes its readings and changes');
SELECT is((SELECT count(*)::integer FROM public.seo_tasks WHERE id = current_setting('test.task')::uuid), 1, 'tasks stay in the Action Plan');
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
