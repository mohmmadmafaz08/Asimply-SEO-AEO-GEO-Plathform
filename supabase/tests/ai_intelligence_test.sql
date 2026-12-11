BEGIN;

SELECT * FROM no_plan();

-- M5 AI Intelligence: browser roles have no access to the AI tables or functions; daily limits count every attempt
-- (retries included) per project and per organization; cache, in-flight and abandoned reservations; Action Plan
-- transitions defined in one place, manual completion never verified; append-only task events; tenant isolation.
-- Every service-role assertion filters by this test's own organizations or projects.

CREATE FUNCTION pg_temp.errcode(p_sql text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE p_sql;
  RETURN 'none';
EXCEPTION WHEN others THEN
  RETURN SQLSTATE;
END;
$$;
CREATE FUNCTION pg_temp.h(p_value text) RETURNS bytea LANGUAGE sql AS $$ SELECT sha256(convert_to(p_value, 'UTF8')) $$;
CREATE FUNCTION pg_temp.reserve(p_project uuid, p_hash text, p_kind text DEFAULT 'summary') RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.ai_reserve_generation(p_project, p_kind, '', pg_temp.h(p_hash), pg_temp.h('evidence'), now(), 'ai-test',
    'gemini', 'test-model', 'clerk_ai_a')
$$;
DO $$
DECLARE fn regprocedure;
BEGIN
  FOR fn IN SELECT p.oid::regprocedure FROM pg_proc p WHERE p.pronamespace = pg_my_temp_schema() LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role, authenticated, anon', fn);
  END LOOP;
END $$;

-- Tenants: organization A (projects A1, A2), organization B (project B1) -------------------------------------------
SELECT set_config('test.org_a', gen_random_uuid()::text, true);
SELECT set_config('test.org_b', gen_random_uuid()::text, true);
SELECT set_config('test.a1', gen_random_uuid()::text, true);
SELECT set_config('test.a2', gen_random_uuid()::text, true);
SELECT set_config('test.b1', gen_random_uuid()::text, true);
INSERT INTO public.organizations (id, name, company_type, created_by) VALUES
  (current_setting('test.org_a')::uuid, 'AI Org A', 'SMB', 'clerk_ai_a'),
  (current_setting('test.org_b')::uuid, 'AI Org B', 'SMB', 'clerk_ai_b');
INSERT INTO public.organization_members (organization_id, user_id, role) VALUES
  (current_setting('test.org_a')::uuid, 'clerk_ai_a', 'owner'), (current_setting('test.org_b')::uuid, 'clerk_ai_b', 'owner');
INSERT INTO public.projects (id, organization_id, name, domain, normalized_url, verification_method) VALUES
  (current_setting('test.a1')::uuid, current_setting('test.org_a')::uuid, 'A1', 'a1.example', 'https://a1.example/', 'html_meta'),
  (current_setting('test.a2')::uuid, current_setting('test.org_a')::uuid, 'A2', 'a2.example', 'https://a2.example/', 'html_meta'),
  (current_setting('test.b1')::uuid, current_setting('test.org_b')::uuid, 'B1', 'b1.example', 'https://b1.example/', 'html_meta');

-- Browser roles: no table or function access ---------------------------------------------------------------------
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"clerk_ai_a","role":"authenticated"}', true);
SELECT is(pg_temp.errcode(format('SELECT count(*) FROM public.%I', t)), '42501', format('authenticated cannot read %s', t))
FROM unnest(ARRAY['ai_project_authorizations', 'ai_usage_limits', 'ai_generations', 'ai_conversations', 'ai_messages',
  'seo_ai_suggestions', 'seo_tasks', 'seo_task_events']) AS t;
SELECT is(pg_temp.errcode(format('SELECT public.ai_usage(%L)', current_setting('test.a1'))), '42501',
  'authenticated cannot read AI usage directly');
SELECT is(pg_temp.errcode(format('SELECT pg_temp.reserve(%L, %L)', current_setting('test.a1'), 'x')), '42501',
  'authenticated cannot reserve a generation');
SELECT is(pg_temp.errcode(format('SELECT public.ai_project_evidence(%L)', current_setting('test.a1'))), '42501',
  'authenticated cannot read the AI evidence');
SELECT is(pg_temp.errcode(format('SELECT public.seo_task_create(%L, %L, %L)', current_setting('test.a1'),
  '{"source":"manual","title":"t","action":"a","priority":"low"}', 'clerk_ai_a')), '42501', 'authenticated cannot create tasks');
SELECT is(pg_temp.errcode('INSERT INTO public.ai_project_authorizations (project_id, organization_id, provider, tier, scope, authorized_by)
  VALUES (''' || current_setting('test.a1') || ''', ''' || current_setting('test.org_a') || ''', ''gemini'', ''unpaid'', ''local_development'', ''me'')'),
  '42501', 'authenticated cannot authorize a project for an AI provider');
RESET ROLE;
SET LOCAL ROLE anon;
SELECT is(pg_temp.errcode('SELECT count(*) FROM public.ai_generations'), '42501', 'anon cannot read generations');
SELECT is(pg_temp.errcode('SELECT count(*) FROM public.seo_tasks'), '42501', 'anon cannot read tasks');
RESET ROLE;

-- Limits: project 2 a day, organization 3 a day (organization A) -------------------------------------------------
SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
INSERT INTO public.ai_usage_limits (organization_id, max_requests_per_project_day, max_requests_per_org_day)
VALUES (current_setting('test.org_a')::uuid, 2, 3);

SELECT set_config('test.g1', pg_temp.reserve(current_setting('test.a1')::uuid, 'one') ->> 'id', true);
SELECT is(pg_temp.reserve(current_setting('test.a1')::uuid, 'one') ->> 'status', 'in_flight',
  'the same input while pending is reported in flight, not sent twice');
SELECT lives_ok(format('SELECT public.ai_finish_generation(%L, %L, %L, 0, 10, 20)', current_setting('test.g1'), '{"headline":"x"}', '[]'),
  'a reserved generation can be finished');
SELECT is(pg_temp.reserve(current_setting('test.a1')::uuid, 'one') ->> 'status', 'cached', 'the same input is served from the cache');
SELECT throws_ok(format('SELECT public.ai_finish_generation(%L, %L, %L, 0, 1, 1)', current_setting('test.g1'), '{}', '[]'),
  'AI003', NULL, 'a finished generation cannot be finished again');

SELECT set_config('test.g2', pg_temp.reserve(current_setting('test.a1')::uuid, 'two') ->> 'id', true);
SELECT is((public.ai_usage(current_setting('test.a1')::uuid) ->> 'used_project')::integer, 2, 'cache hits do not count; two attempts used');
SELECT throws_ok(format('SELECT pg_temp.reserve(%L, %L)', current_setting('test.a1'), 'three'), 'AI001', NULL,
  'a third request for the project is refused');
SELECT throws_ok(format('SELECT public.ai_reserve_retry(%L)', current_setting('test.g2')), 'AI001', NULL,
  'a retry counts against the project limit');
SELECT is((SELECT attempts FROM public.ai_generations WHERE id = current_setting('test.g2')::uuid), 1, 'the refused retry added no attempt');

SELECT set_config('test.g3', pg_temp.reserve(current_setting('test.a2')::uuid, 'a2') ->> 'id', true);
SELECT is((public.ai_usage(current_setting('test.a2')::uuid) ->> 'used_org')::integer, 3, 'the organization has used three attempts');
SELECT throws_ok(format('SELECT pg_temp.reserve(%L, %L, %L)', current_setting('test.a2'), 'a2-plan', 'plan'), 'AI002', NULL,
  'the organization limit applies across its projects');
SELECT is(pg_temp.reserve(current_setting('test.b1')::uuid, 'b1') ->> 'status', 'reserved', 'another organization has its own limits');
SELECT is((public.ai_usage(current_setting('test.b1')::uuid) ->> 'project_limit')::integer, 10, 'the default project limit is 10');
SELECT is((public.ai_usage(current_setting('test.b1')::uuid) ->> 'org_limit')::integer, 20, 'the default organization limit is 20');
SELECT is((public.ai_usage(current_setting('test.b1')::uuid) ->> 'used_org')::integer, 1, 'usage of organization A is not counted for B');

-- Retries: at most three attempts per generation (raise the limits for this part)
UPDATE public.ai_usage_limits SET max_requests_per_project_day = 100, max_requests_per_org_day = 100
WHERE organization_id = current_setting('test.org_a')::uuid;
SELECT is((public.ai_reserve_retry(current_setting('test.g3')::uuid) ->> 'attempts')::integer, 2, 'a retry adds an attempt');
SELECT is((public.ai_reserve_retry(current_setting('test.g3')::uuid) ->> 'attempts')::integer, 3, 'a second retry adds another');
SELECT throws_ok(format('SELECT public.ai_reserve_retry(%L)', current_setting('test.g3')), 'AI003', NULL, 'a fourth attempt is refused');
SELECT is((public.ai_usage(current_setting('test.a2')::uuid) ->> 'used_project')::integer, 3, 'every attempt counts toward usage');
SELECT lives_ok(format('SELECT public.ai_fail_generation(%L, %L, NULL, NULL)', current_setting('test.g3'), 'AI_TIMEOUT'),
  'a generation can be marked failed');
SELECT throws_ok(format('SELECT public.ai_reserve_retry(%L)', current_setting('test.g3')), 'AI003', NULL, 'a failed generation cannot be retried');
SELECT is(pg_temp.reserve(current_setting('test.a2')::uuid, 'a2') ->> 'status', 'reserved', 'a failed input can be requested again');

-- A pending reservation older than three minutes is abandoned instead of blocking
UPDATE public.ai_generations SET created_at = now() - interval '4 minutes' WHERE id = current_setting('test.g2')::uuid;
SELECT is(pg_temp.reserve(current_setting('test.a1')::uuid, 'two') ->> 'status', 'reserved', 'an abandoned reservation does not block');
SELECT is((SELECT error_code FROM public.ai_generations WHERE id = current_setting('test.g2')::uuid), 'ABANDONED',
  'the abandoned reservation is marked failed');

-- Action Plan ---------------------------------------------------------------------------------------------------
SELECT set_config('test.t1', public.seo_task_create(current_setting('test.a1')::uuid,
  '{"source":"recommendation","source_ref":"rec-1","title":"Add a meta description","action":"Write one.","priority":"high"}',
  'clerk_ai_a') ->> 'id', true);
SELECT is(public.seo_task_create(current_setting('test.a1')::uuid,
  '{"source":"recommendation","source_ref":"rec-1","title":"Again","action":"Again.","priority":"low"}', 'clerk_ai_a') ->> 'created',
  'false', 'a second open task for the same recommendation returns the first');
SELECT is(public.seo_task_create(current_setting('test.a1')::uuid,
  '{"source":"ai_plan","source_ref":"gen:0","title":"Plan item","action":"Do it.","priority":"medium"}', 'clerk_ai_a') ->> 'created',
  'true', 'a plan item becomes a task');
SELECT is(public.seo_task_create(current_setting('test.a1')::uuid,
  '{"source":"ai_plan","source_ref":"gen:0","title":"Plan item","action":"Do it.","priority":"medium"}', 'clerk_ai_a') ->> 'created',
  'false', 'the same plan item is not added twice');
SELECT is((SELECT status FROM public.seo_tasks WHERE id = current_setting('test.t1')::uuid), 'suggested', 'new tasks are suggested');

SELECT throws_ok(format('SELECT public.seo_task_transition(%L, %L, %L, %L)', current_setting('test.t1'), current_setting('test.a1'),
  'verified', 'clerk_ai_a'), 'TS001', NULL, 'a user cannot mark a task verified');
SELECT throws_ok(format('SELECT public.seo_task_transition(%L, %L, %L, %L)', current_setting('test.t1'), current_setting('test.a1'),
  'approved', 'clerk_ai_a'), 'TS001', NULL, 'transitions not defined are refused');
SELECT is(public.seo_task_transition(current_setting('test.t1')::uuid, current_setting('test.a1')::uuid, 'in_progress', 'clerk_ai_a') ->> 'status',
  'in_progress', 'suggested to in progress');
SELECT is(public.seo_task_transition(current_setting('test.t1')::uuid, current_setting('test.a1')::uuid, 'applied', 'clerk_ai_a')
  ->> 'completion_source', 'manual', 'a user completion is recorded as manual');
SELECT throws_ok(format('SELECT public.seo_task_transition(%L, %L, %L, %L)', current_setting('test.t1'), current_setting('test.a1'),
  'verified', 'clerk_ai_a'), 'TS001', NULL, 'a manual completion cannot become verified');
SELECT throws_ok(format('UPDATE public.seo_tasks SET status = %L, completion_source = %L WHERE id = %L', 'verified', 'manual',
  current_setting('test.t1')), '23514', NULL, 'the table refuses a verified task without an integration completion');
SELECT is(public.seo_task_transition(current_setting('test.t1')::uuid, current_setting('test.a1')::uuid, 'in_progress', 'clerk_ai_a')
  ->> 'completion_source', NULL, 'a manual completion can be reopened');
SELECT throws_ok(format('SELECT public.seo_task_transition(%L, %L, %L, %L)', current_setting('test.t1'), current_setting('test.b1'),
  'rejected', 'clerk_ai_b'), 'P0002', NULL, 'a task cannot be changed through another project');
SELECT throws_ok(format('SELECT public.seo_task_update(%L, %L, %L, %L)', current_setting('test.t1'), current_setting('test.a1'),
  '{"status":"verified"}', 'clerk_ai_a'), '22023', NULL, 'status cannot be changed through an edit');
SELECT lives_ok(format('SELECT public.seo_task_update(%L, %L, %L, %L)', current_setting('test.t1'), current_setting('test.a1'),
  '{"notes":"Checked with the team."}', 'clerk_ai_a'), 'notes can be edited');
SELECT is(public.seo_task_transition(current_setting('test.t1')::uuid, current_setting('test.a1')::uuid, 'rejected', 'clerk_ai_a') ->> 'status',
  'rejected', 'in progress to rejected');
SELECT is(public.seo_task_create(current_setting('test.a1')::uuid,
  '{"source":"recommendation","source_ref":"rec-1","title":"Again","action":"Again.","priority":"low"}', 'clerk_ai_a') ->> 'created',
  'true', 'a rejected recommendation can be planned again');

SELECT is((SELECT array_agg(event || ':' || coalesce(to_status, '-') || ':' || coalesce(completion_source, '-') ORDER BY id)
  FROM public.seo_task_events WHERE task_id = current_setting('test.t1')::uuid),
  ARRAY['created:suggested:-', 'status:in_progress:-', 'status:applied:manual', 'status:in_progress:-', 'edited:-:-', 'status:rejected:-'],
  'every change appends an event');
SELECT is(pg_temp.errcode(format('UPDATE public.seo_task_events SET actor = %L WHERE task_id = %L', 'x', current_setting('test.t1'))),
  '42501', 'task events cannot be updated');
SELECT is(pg_temp.errcode(format('DELETE FROM public.seo_task_events WHERE task_id = %L', current_setting('test.t1'))),
  '42501', 'task events cannot be deleted');

-- Saved suggestions: only title and description suggestions carry an executable action type
SELECT throws_ok(format('INSERT INTO public.seo_ai_suggestions (project_id, organization_id, kind, action_type, proposed_value, created_by, updated_by)
  VALUES (%L, %L, %L, %L, %L, %L, %L)', current_setting('test.a1'), current_setting('test.org_a'), 'h1', 'set_seo_title', 'x', 'a', 'a'),
  '23514', NULL, 'an action type must match the suggestion kind');

-- Evidence: null for an unknown project, and never the raw homepage URL or verification token
SELECT is(public.ai_project_evidence(gen_random_uuid()), NULL, 'no evidence for an unknown project');
SELECT is(public.ai_project_evidence(current_setting('test.a1')::uuid) -> 'project' ->> 'domain', 'a1.example', 'evidence names the project');
SELECT is(public.ai_project_evidence(current_setting('test.a1')::uuid)::text ~ 'verification_token|normalized_url', false,
  'evidence has no verification token or raw URL fields');

RESET ROLE;
SELECT * FROM finish();
ROLLBACK;
