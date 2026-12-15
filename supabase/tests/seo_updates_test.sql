BEGIN;

SELECT * FROM no_plan();

-- M8: official Google updates, impact assessments and recovery decisions. Ingestion is leased, idempotent and keeps
-- revisions (append-only); writers are service_role only; assessments are stale-protected by generation and data date;
-- manual assessments are reserved atomically; recovery decisions re-check the role; members read masked results through
-- the invoker RPCs, and one organization never reads another's assessments or decisions. Every service_role assertion
-- filters by this test's own rows (real development data, including real official updates, lives beside it).

CREATE FUNCTION pg_temp.errcode(p_sql text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE p_sql;
  RETURN 'none';
EXCEPTION WHEN others THEN
  RETURN SQLSTATE;
END;
$$;
-- One feed item as _shared/seo/updates/parse.ts produces it.
CREATE FUNCTION pg_temp.item(p_id text, p_title text, p_end timestamptz, p_hash text) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('external_id', p_id, 'kind', 'core_update', 'title', p_title, 'summary', 'Released the update.',
    'posts', jsonb_build_array(jsonb_build_object('at', '2026-09-01T16:00:00Z', 'status', 'SERVICE_INFORMATION', 'text', 'Released the update.')),
    'status', CASE WHEN p_end IS NULL THEN 'ongoing' ELSE 'completed' END, 'severity', 'low', 'status_impact', 'SERVICE_INFORMATION',
    'products', jsonb_build_array('Ranking'), 'started_at', '2026-09-01T16:00:00Z', 'ended_at', p_end, 'start_date', '2026-09-01',
    'end_date', (p_end AT TIME ZONE 'America/Los_Angeles')::date, 'source_url', 'https://status.search.google.com/incidents/' || p_id,
    'docs_url', 'https://developers.google.com/search/updates/core-updates', 'content_hash', encode(sha256(convert_to(p_hash, 'UTF8')), 'hex'));
$$;
DO $$
DECLARE fn regprocedure;
BEGIN
  FOR fn IN SELECT p.oid::regprocedure FROM pg_proc p WHERE p.pronamespace = pg_my_temp_schema() LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role, authenticated, anon', fn);
  END LOOP;
END $$;

-- Tenants: A (owner clerk_u_a, viewer clerk_u_v, editor clerk_u_e), B (owner clerk_u_b) -------------------------------
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"clerk_u_a","role":"authenticated"}', true);
SELECT set_config('test.org', public.create_organization('Updates Org', 'Agency')::text, true);
WITH p AS (INSERT INTO public.projects (organization_id, name, domain, normalized_url, verification_method)
  VALUES (current_setting('test.org')::uuid, 'Updates site', 'u.example', 'https://u.example/', 'html_meta') RETURNING id)
SELECT set_config('test.project', (SELECT id::text FROM p), true);
SELECT set_config('request.jwt.claims', '{"sub":"clerk_u_b","role":"authenticated"}', true);
SELECT set_config('test.org_b', public.create_organization('Other Updates Org', 'SMB')::text, true);
WITH p AS (INSERT INTO public.projects (organization_id, name, domain, normalized_url, verification_method)
  VALUES (current_setting('test.org_b')::uuid, 'Other updates site', 'uo.example', 'https://uo.example/', 'html_meta') RETURNING id)
SELECT set_config('test.project_b', (SELECT id::text FROM p), true);
RESET ROLE;
INSERT INTO public.organization_members (organization_id, user_id, role) VALUES
  (current_setting('test.org')::uuid, 'clerk_u_v', 'viewer'), (current_setting('test.org')::uuid, 'clerk_u_e', 'editor');

-- Writers are service_role only ---------------------------------------------------------------------------------------
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"clerk_u_a","role":"authenticated"}', true);
SELECT is(pg_temp.errcode('SELECT public.search_updates_sync_begin(''google_search_status'', 60)'), '42501', 'members cannot start an ingestion');
SELECT is(pg_temp.errcode(format('SELECT public.search_updates_store(%L, %L, %L)', 'google_search_status', gen_random_uuid(), '[]')), '42501',
  'members cannot store official updates');
SELECT is(pg_temp.errcode(format('SELECT public.seo_store_update_assessments(%L, %L)', current_setting('test.project'), '{}')), '42501',
  'members cannot store assessments');
SELECT is(pg_temp.errcode(format('SELECT public.seo_update_impact_evidence(%L, %L, %L, %L, %L, %L)', current_setting('test.project'),
  '2026-10-01', '2026-10-28', '2026-08-04', '2026-08-31', '2026-09-01')), '42501', 'members cannot call the evidence loader');
SELECT is(pg_temp.errcode(format('SELECT public.seo_update_site_days(%L, %L, %L)', current_setting('test.project'), '2026-10-01', '2026-10-28')),
  '42501', 'members cannot call the site-days loader');
SELECT is(pg_temp.errcode(format('SELECT public.seo_impact_reserve(%L, 120)', current_setting('test.project'))), '42501',
  'members cannot reserve an assessment directly');
SELECT is(pg_temp.errcode(format('SELECT public.seo_recovery_item_save(%L, %L, %L, %L, NULL, NULL, %L)', current_setting('test.project'),
  gen_random_uuid(), 'manual-actions', 'dismissed', 'clerk_u_a')), '42501', 'members cannot save recovery decisions directly');
SELECT is(pg_temp.errcode(format('SELECT public.seo_update_ai_evidence(%L, %L)', current_setting('test.project'), gen_random_uuid())), '42501',
  'members cannot call the AI evidence loader');
SELECT is(pg_temp.errcode('INSERT INTO public.search_updates (source, external_id, kind, title, status, started_at, start_date, source_url, content_hash) '
  || 'VALUES (''google_search_status'', ''fake1234'', ''core_update'', ''Fake'', ''ongoing'', now(), current_date, ''https://status.search.google.com/x'', sha256(''x''))'),
  '42501', 'members cannot insert an update (no fabricated announcements)');
SELECT is(pg_temp.errcode('SELECT lease_token FROM public.search_update_sync'), '42501', 'the ingestion lease token is not readable');
SELECT is(pg_temp.errcode('SELECT content_hash FROM public.search_updates'), '42501', 'the content hash is not readable');
SELECT is(pg_temp.errcode('SELECT previous FROM public.search_update_revisions'), '42501', 'earlier versions are read through the RPC only');
RESET ROLE;

-- Ingestion: lease, idempotency, revisions ----------------------------------------------------------------------------
SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
UPDATE public.search_update_sync SET lease_token = NULL, lease_until = NULL WHERE source = 'google_search_status';
SELECT set_config('test.token', public.search_updates_sync_begin('google_search_status', 60)::text, true);
SELECT isnt(current_setting('test.token'), '', 'the first ingestion receives a lease');
SELECT is(public.search_updates_sync_begin('google_search_status', 60), NULL, 'a second ingestion is refused while the lease holds');
SELECT is(pg_temp.errcode(format('SELECT public.search_updates_store(%L, %L, %L)', 'google_search_status', gen_random_uuid(),
  jsonb_build_array(pg_temp.item('pgtapUpd1', 'Test core update', NULL, 'v1')))), 'SU001', 'storing without the lease is refused');
SELECT is(public.search_updates_store('google_search_status', current_setting('test.token')::uuid,
  jsonb_build_array(pg_temp.item('pgtapUpd1', 'Test core update', NULL, 'v1'), pg_temp.item('pgtapUpd2', 'Second test update', '2026-09-03T10:00:00Z', 'w1'))),
  '{"inserted": 2, "revised": 0, "unchanged": 0}'::jsonb, 'a new feed inserts its updates');
SELECT is((SELECT lease_token FROM public.search_update_sync WHERE source = 'google_search_status'), NULL, 'storing releases the lease');
SELECT is((SELECT last_status FROM public.search_update_sync WHERE source = 'google_search_status'), 'succeeded', 'the success is recorded');

SELECT set_config('test.token', public.search_updates_sync_begin('google_search_status', 60)::text, true);
SELECT is(public.search_updates_store('google_search_status', current_setting('test.token')::uuid,
  jsonb_build_array(pg_temp.item('pgtapUpd1', 'Test core update', NULL, 'v1'), pg_temp.item('pgtapUpd2', 'Second test update', '2026-09-03T10:00:00Z', 'w1'))),
  '{"inserted": 0, "revised": 0, "unchanged": 2}'::jsonb, 'the same feed again changes nothing (idempotent)');
SELECT is((SELECT count(*)::integer FROM public.search_updates WHERE external_id IN ('pgtapUpd1', 'pgtapUpd2')), 2, 'no duplicate rows');

SELECT set_config('test.token', public.search_updates_sync_begin('google_search_status', 60)::text, true);
SELECT is(public.search_updates_store('google_search_status', current_setting('test.token')::uuid,
  jsonb_build_array(pg_temp.item('pgtapUpd1', 'Test core update', '2026-09-12T18:00:00Z', 'v2'))),
  '{"inserted": 0, "revised": 1, "unchanged": 0}'::jsonb, 'Google completing the rollout is a revision');
SELECT set_config('test.update', (SELECT id::text FROM public.search_updates WHERE external_id = 'pgtapUpd1'), true);
SELECT set_config('test.update2', (SELECT id::text FROM public.search_updates WHERE external_id = 'pgtapUpd2'), true);
SELECT results_eq(format('SELECT status, end_date, revision FROM public.search_updates WHERE id = %L', current_setting('test.update')),
  $$VALUES ('completed'::text, '2026-09-12'::date, 2)$$, 'the stored update carries the correction and its revision number');
SELECT results_eq(format('SELECT revision, changed, previous ->> ''status'' FROM public.search_update_revisions WHERE update_id = %L ORDER BY revision',
  current_setting('test.update')), $$VALUES (1, '{created}'::text[], NULL::text), (2, '{status,ended_at}'::text[], 'ongoing'::text)$$,
  'the earlier version and the changed fields are kept');
SELECT is(pg_temp.errcode(format('UPDATE public.search_update_revisions SET changed = ''{}'' WHERE update_id = %L', current_setting('test.update'))),
  '42501', 'revisions are append-only, even for service_role');
SELECT is(pg_temp.errcode(format('DELETE FROM public.search_update_revisions WHERE update_id = %L', current_setting('test.update'))), '42501',
  'revisions cannot be deleted');
SELECT set_config('test.token', public.search_updates_sync_begin('google_search_status', 60)::text, true);
SELECT is(public.search_updates_sync_fail('google_search_status', current_setting('test.token')::uuid, 'FEED_HTTP_ERROR'), '{"recorded": true}'::jsonb,
  'a failed ingestion is recorded');
SELECT results_eq('SELECT last_status, last_error_code, lease_token IS NULL FROM public.search_update_sync WHERE source = ''google_search_status''',
  $$VALUES ('failed'::text, 'FEED_HTTP_ERROR'::text, true)$$, 'with its code, the lease released and the stored updates kept');
SELECT is((SELECT count(*)::integer FROM public.search_updates WHERE external_id IN ('pgtapUpd1', 'pgtapUpd2')), 2, 'a failure deletes nothing');
SELECT is(pg_temp.errcode(format('SELECT public.search_updates_store(%L, %L, %L)', 'google_search_status', gen_random_uuid(),
  jsonb_build_array(pg_temp.item('bad id!', 'x', NULL, 'z')))), 'SU001', 'without a lease, even a malformed item is refused first');

-- Assessments: generation and data-date stale guard -------------------------------------------------------------------
CREATE FUNCTION pg_temp.assessment(p_update text, p_through date, p_outcome text) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('update_id', p_update, 'engine_version', 'impact-v2', 'update_revision', 2, 'outcome', p_outcome, 'stage', 'final',
    'detail', 'Material change: clicks declined.', 'data_through', p_through, 'baseline_start', '2026-08-04', 'baseline_end', '2026-08-31',
    'rollout_start', '2026-09-01', 'rollout_end', '2026-09-12', 'post_start', '2026-09-13', 'post_end', '2026-10-10', 'window_days', 28,
    'result', jsonb_build_object('headline', jsonb_build_object('clicks', jsonb_build_object('previous', 100, 'current', 50)),
      'contributors', jsonb_build_object('pages', jsonb_build_array(jsonb_build_object('label', 'https://u.example/p?token=secret'))),
      'recovery', jsonb_build_object('items', jsonb_build_array(jsonb_build_object('key', 'manual-actions', 'title', 'Check manual actions'),
        jsonb_build_object('key', 'page:abcdef0123456789', 'title', 'Review the page')))));
$$;
GRANT EXECUTE ON FUNCTION pg_temp.assessment(text, date, text) TO service_role;
SELECT is(pg_temp.errcode(format('SELECT public.seo_store_update_assessments(%L, %L)', current_setting('test.project'),
  jsonb_build_object('assessments', jsonb_build_array(pg_temp.assessment(current_setting('test.update'), '2026-10-20', 'decline'))))), '22023',
  'an assessment needs a generation');
SELECT set_config('test.g_old', public.seo_monitoring_begin(current_setting('test.project')::uuid)::text, true);
SELECT set_config('test.g_new', public.seo_monitoring_begin(current_setting('test.project')::uuid)::text, true);
SELECT is(public.seo_store_update_assessments(current_setting('test.project')::uuid, jsonb_build_object('generation', current_setting('test.g_new')::bigint,
  'assessments', jsonb_build_array(pg_temp.assessment(current_setting('test.update'), '2026-10-20', 'decline')))),
  '{"stored": 1, "stale": 0}'::jsonb, 'the newer assessment is stored');
SELECT is(public.seo_store_update_assessments(current_setting('test.project')::uuid, jsonb_build_object('generation', current_setting('test.g_old')::bigint,
  'assessments', jsonb_build_array(pg_temp.assessment(current_setting('test.update'), '2026-10-25', 'improvement')))),
  '{"stored": 0, "stale": 1}'::jsonb, 'an assessment that started earlier and finishes later is refused as stale');
SELECT is(public.seo_store_update_assessments(current_setting('test.project')::uuid, jsonb_build_object('generation',
  public.seo_monitoring_begin(current_setting('test.project')::uuid), 'assessments',
  jsonb_build_array(pg_temp.assessment(current_setting('test.update'), '2026-10-15', 'improvement')))),
  '{"stored": 0, "stale": 1}'::jsonb, 'an assessment of older data is refused as stale');
SELECT is((SELECT outcome FROM public.seo_update_assessments WHERE project_id = current_setting('test.project')::uuid), 'decline',
  'the stored result is unchanged by stale writes');
SELECT is(public.seo_store_update_assessments(current_setting('test.project')::uuid, jsonb_build_object('generation',
  public.seo_monitoring_begin(current_setting('test.project')::uuid), 'assessments',
  jsonb_build_array(pg_temp.assessment(current_setting('test.update'), '2026-10-20', 'mixed')))),
  '{"stored": 1, "stale": 0}'::jsonb, 'a later re-assessment of the same data replaces it (one row per project and update)');
SELECT is((SELECT count(*)::integer FROM public.seo_update_assessments WHERE project_id = current_setting('test.project')::uuid), 1, 'no duplicate assessment');
SELECT is((SELECT result_display #>> '{contributors,pages,0,label}' FROM public.seo_update_assessments WHERE project_id = current_setting('test.project')::uuid),
  'https://u.example/p?token=***', 'members see a masked result');
SELECT is(pg_temp.errcode(format('SELECT public.seo_store_update_assessments(%L, %L)', current_setting('test.project'),
  jsonb_build_object('generation', public.seo_monitoring_begin(current_setting('test.project')::uuid), 'assessments',
    jsonb_build_array(pg_temp.assessment(current_setting('test.update'), '2026-10-20', 'recovered'))))), '23514', 'only the defined outcome classes are stored');
-- Project B gets its own assessment of the same shared update.
SELECT is(public.seo_store_update_assessments(current_setting('test.project_b')::uuid, jsonb_build_object('generation',
  public.seo_monitoring_begin(current_setting('test.project_b')::uuid), 'assessments',
  jsonb_build_array(pg_temp.assessment(current_setting('test.update'), '2026-10-20', 'improvement')))),
  '{"stored": 1, "stale": 0}'::jsonb, 'another organization assesses the same official update separately');

-- Manual assessment reservations ----------------------------------------------------------------------------------------
SELECT set_config('test.reservation', public.seo_impact_reserve(current_setting('test.project')::uuid, 120) ->> 'token', true);
SELECT isnt(current_setting('test.reservation'), '', 'the first manual assessment is reserved');
SELECT is(public.seo_impact_reserve(current_setting('test.project')::uuid, 120) ->> 'reserved', 'false', 'a second one within the interval is refused');
SELECT is(public.seo_impact_release(current_setting('test.project')::uuid, gen_random_uuid()) ->> 'released', 'false', 'another token releases nothing');
SELECT is(public.seo_impact_release(current_setting('test.project')::uuid, current_setting('test.reservation')::uuid) ->> 'released', 'true',
  'the reservation is released by its own token');
SELECT is(public.seo_impact_reserve(current_setting('test.project')::uuid, 120) ->> 'reserved', 'true', 'and can be claimed again at once');

-- Recovery decisions: role re-check, known items only, task links -------------------------------------------------------
SELECT is(pg_temp.errcode(format('SELECT public.seo_recovery_item_save(%L, %L, %L, %L, NULL, NULL, %L)', current_setting('test.project'),
  current_setting('test.update'), 'manual-actions', 'dismissed', 'clerk_u_v')), 'MS001', 'a viewer cannot decide');
SELECT is(pg_temp.errcode(format('SELECT public.seo_recovery_item_save(%L, %L, %L, %L, NULL, NULL, %L)', current_setting('test.project'),
  current_setting('test.update'), 'manual-actions', 'dismissed', 'clerk_u_b')), 'MS001', 'a member of another organization cannot decide');
SELECT is(pg_temp.errcode(format('SELECT public.seo_recovery_item_save(%L, %L, %L, %L, NULL, NULL, %L)', current_setting('test.project'),
  current_setting('test.update'), 'invented-item', 'dismissed', 'clerk_u_e')), 'P0002', 'only recommendations of the stored assessment exist');
SELECT is(pg_temp.errcode(format('SELECT public.seo_recovery_item_save(%L, %L, %L, %L, NULL, NULL, %L)', current_setting('test.project'),
  current_setting('test.update2'), 'manual-actions', 'dismissed', 'clerk_u_e')), 'P0002', 'an update without an assessment has no recommendations');
SELECT is(pg_temp.errcode(format('SELECT public.seo_recovery_item_save(%L, %L, %L, %L, NULL, NULL, %L)', current_setting('test.project'),
  current_setting('test.update'), 'manual-actions', 'task_created', 'clerk_u_e')), '22023', 'task_created is set only by task creation');
SELECT is(public.seo_recovery_item_save(current_setting('test.project')::uuid, current_setting('test.update')::uuid, 'manual-actions', 'dismissed',
  NULL, '  Checked: no manual actions.  ', 'clerk_u_e'), '{"status": "dismissed"}'::jsonb, 'an editor dismisses with a note');
SELECT is(public.seo_recovery_item_save(current_setting('test.project')::uuid, current_setting('test.update')::uuid, 'page:abcdef0123456789', 'open',
  'Rewrite the introduction.', NULL, 'clerk_u_e'), '{"status": "open"}'::jsonb, 'an editor edits the action of an open item');
SELECT is(public.seo_recovery_task_created(current_setting('test.project')::uuid, current_setting('test.update')::uuid, 'page:abcdef0123456789',
  '66666666-6666-4666-8666-666666666666', 'clerk_u_e') ->> 'status', 'task_created', 'task creation is recorded');
SELECT is(pg_temp.errcode(format('SELECT public.seo_recovery_item_save(%L, %L, %L, %L, NULL, NULL, %L)', current_setting('test.project'),
  current_setting('test.update'), 'page:abcdef0123456789', 'dismissed', 'clerk_u_e')), 'RC001', 'an item with a task changes in the Action Plan');
SELECT results_eq(format('SELECT item_key, status, action_override, note FROM public.seo_recovery_items WHERE project_id = %L ORDER BY item_key',
  current_setting('test.project')), $$VALUES ('manual-actions'::text, 'dismissed'::text, NULL::text, 'Checked: no manual actions.'::text),
  ('page:abcdef0123456789'::text, 'task_created'::text, 'Rewrite the introduction.'::text, NULL::text)$$, 'decisions are stored per project');

-- Action Plan: algorithm_update tasks are deduplicated --------------------------------------------------------------------
SELECT set_config('test.task', (public.seo_task_create(current_setting('test.project')::uuid, jsonb_build_object('source', 'algorithm_update',
  'source_ref', current_setting('test.update') || ':manual-actions', 'title', 'Check manual actions', 'action', 'Open Search Console.', 'priority', 'medium',
  'horizon', 'now'), 'clerk_u_e') ->> 'id'), true);
SELECT is(public.seo_task_create(current_setting('test.project')::uuid, jsonb_build_object('source', 'algorithm_update',
  'source_ref', current_setting('test.update') || ':manual-actions', 'title', 'Again', 'action', 'Again.', 'priority', 'medium'), 'clerk_u_e') ->> 'id',
  current_setting('test.task'), 'the same recommendation gives the same task');
SELECT is(pg_temp.errcode(format('INSERT INTO public.ai_generations (project_id, organization_id, kind, subject_key, input_hash, evidence_digest, prompt_version, provider, model, requested_by) '
  || 'VALUES (%L, %L, ''recovery'', %L, sha256(''a''), sha256(''b''), ''ai-v4'', ''gemini'', ''m'', ''x'')', current_setting('test.project'), current_setting('test.org'),
  current_setting('test.update'))), 'none', 'recovery is an AI generation kind');

-- Impact evidence (impact-v2): comparable audits only, sections, impression and position movers ------------------------------
RESET ROLE;
CREATE FUNCTION pg_temp.audit(p_scope text, p_finished timestamptz, p_findings text[], p_signals text DEFAULT 'collected', p_paths text[] DEFAULT '{/a/one}') RETURNS uuid
LANGUAGE plpgsql AS $$
DECLARE run uuid; project uuid := current_setting('test.project')::uuid; org uuid := current_setting('test.org')::uuid; path text; page uuid;
BEGIN
  INSERT INTO public.analysis_runs (project_id, organization_id, requested_by, scope, page_limit, status, stage, finished_at, created_at, engine_version, rule_manifest)
  VALUES (project, org, 'clerk_u_a', p_scope, CASE p_scope WHEN 'site' THEN 10 ELSE 1 END, 'succeeded', 'completed', p_finished, p_finished, 'v2',
    '{"engine":"v2","extractor_version":"html-v3","rules":{"metadata.description.missing":1}}') RETURNING id INTO run;
  FOREACH path IN ARRAY p_paths LOOP
    INSERT INTO public.analysis_pages (run_id, project_id, organization_id, url, normalized_url, url_hash, fetch_status, http_status, title, word_count, depth, source,
      signal_status, content_stats)
    VALUES (run, project, org, 'https://u.example' || path, 'https://u.example' || path, sha256(convert_to('https://u.example' || path, 'UTF8')), 'fetched', 200, 'T', 300, 1, 'link',
      (SELECT jsonb_object_agg(s, p_signals) FROM unnest(array['rendered_head','source_head','response_headers','redirects','headings','links','images','structured_data',
        'questions','entities','content']) AS s), '{"extractor_version":"html-v3","word_count_source":"html","truncated_fields":[]}') RETURNING id INTO page;
    IF path = ANY (p_findings) THEN
      INSERT INTO public.analysis_findings (run_id, page_id, project_id, organization_id, scope, rule_id, rule_version, category, severity, title, description,
        recommendation, evidence, attribution, origin)
      VALUES (run, page, project, org, 'page', 'metadata.description.missing', 1, 'metadata', 'medium', 'No description', 'D', 'R', '{}', 'website', 'page_rule');
    END IF;
  END LOOP;
  RETURN run;
END $$;
CREATE FUNCTION pg_temp.evidence() RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.seo_update_impact_evidence(current_setting('test.project')::uuid, '2026-09-13', '2026-10-10', '2026-08-04', '2026-08-31', '2026-09-01') $$;
GRANT EXECUTE ON FUNCTION pg_temp.evidence() TO service_role;
CREATE FUNCTION pg_temp.dim(p_dimension text, p_date date, p_key text, p_clicks integer, p_impressions integer, p_position numeric) RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.gsc_dimension_daily (project_id, organization_id, search_type, dimension, date, key, page_key_hash, clicks, impressions, position)
  VALUES (current_setting('test.project')::uuid, current_setting('test.org')::uuid, 'web', p_dimension, p_date, p_key,
    CASE WHEN p_dimension = 'page' THEN sha256(convert_to(p_key, 'UTF8')) END, p_clicks, p_impressions, p_position) $$;
SELECT pg_temp.dim('page', d, 'https://u.example/a/one', CASE WHEN d < '2026-09-01' THEN 300 ELSE 100 END, 5000, 4) FROM (VALUES ('2026-08-10'::date), ('2026-09-20')) AS v(d);
SELECT pg_temp.dim('page', d, 'https://u.example/b/two?token=secret', 50, CASE WHEN d < '2026-09-01' THEN 9000 ELSE 2000 END, CASE WHEN d < '2026-09-01' THEN 3 ELSE 9 END)
  FROM (VALUES ('2026-08-10'::date), ('2026-09-20')) AS v(d);
SELECT pg_temp.dim('query', d, 'plumber', CASE WHEN d < '2026-09-01' THEN 200 ELSE 80 END, 4000, 4) FROM (VALUES ('2026-08-10'::date), ('2026-09-20')) AS v(d);

SELECT pg_temp.audit('homepage', '2026-08-20T10:00:00Z', '{}');
SELECT pg_temp.audit('site', '2026-09-20T10:00:00Z', '{/a/one,/b/two}', 'collected', '{/a/one,/b/two}');
SET LOCAL ROLE service_role;
SELECT is(pg_temp.evidence() -> 'new_findings', 'null'::jsonb, 'a homepage audit before and a site audit after are not compared: nothing is called new');
SELECT is(pg_temp.evidence() #> '{audit,before}', 'null'::jsonb, 'no earlier audit of the same scope');
RESET ROLE;
SELECT pg_temp.audit('site', '2026-08-22T10:00:00Z', '{}');
SET LOCAL ROLE service_role;
SELECT is((SELECT array_agg(f ->> 'page') FROM jsonb_array_elements(pg_temp.evidence() -> 'new_findings') AS f), array['https://u.example/a/one'],
  'same scope: only the finding on the page the earlier audit checked is new');
SELECT is(pg_temp.evidence() #>> '{audit,new_total}', '1', 'one finding is confirmed as new');
SELECT is(pg_temp.evidence() #>> '{audit,not_comparable}', '1', 'the one on a page the earlier audit did not fetch is counted as not comparable');
SELECT matches(pg_temp.evidence() #>> '{new_findings,0,fingerprint}', '^[0-9a-f]{64}$', 'findings carry the fingerprint that later audits share');
SELECT results_eq($$SELECT s ->> 'label', (s #>> '{current,clicks}')::integer - (s #>> '{previous,clicks}')::integer FROM jsonb_array_elements(pg_temp.evidence() -> 'sections') AS s$$,
  $$VALUES ('/a/'::text, -200), ('/b/'::text, 0)$$, 'pages add up by section');
SELECT ok(EXISTS (SELECT 1 FROM jsonb_array_elements(pg_temp.evidence() -> 'pages') AS p WHERE p ->> 'label' = 'https://u.example/b/two?token=***'),
  'a page whose impressions and position fell is listed although its clicks did not move, masked');
SELECT is(pg_temp.evidence() -> 'query_clicks', '{"previous": 200, "current": 80}'::jsonb, 'the clicks the query rows cover');
RESET ROLE;
-- An earlier audit that did not collect the signal cannot confirm absence.
DELETE FROM public.analysis_runs WHERE project_id = current_setting('test.project')::uuid AND scope = 'site' AND finished_at < '2026-09-01';
SELECT pg_temp.audit('site', '2026-08-23T10:00:00Z', '{}', 'unavailable');
SET LOCAL ROLE service_role;
SELECT is(pg_temp.evidence() #>> '{audit,new_total}', '0', 'an audit without the needed signal confirms nothing as new');
SELECT is(pg_temp.evidence() #>> '{audit,not_comparable}', '2', 'and says how much could not be compared');

-- Member reads: masked, tenant-isolated -------------------------------------------------------------------------------
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"clerk_u_v","role":"authenticated"}', true);
SELECT is(public.seo_search_updates(current_setting('test.project')::uuid) ->> 'status', 'ok', 'a viewer reads the timeline');
SELECT is((SELECT u ->> 'title' FROM jsonb_array_elements(public.seo_search_updates(current_setting('test.project')::uuid) -> 'updates') AS u
  WHERE u ->> 'id' = current_setting('test.update')), 'Test core update', 'the timeline lists the shared official update');
SELECT is((SELECT u #>> '{assessment,outcome}' FROM jsonb_array_elements(public.seo_search_updates(current_setting('test.project')::uuid) -> 'updates') AS u
  WHERE u ->> 'id' = current_setting('test.update')), 'mixed', 'with this project''s own assessment');
SELECT is((SELECT u -> 'assessment' FROM jsonb_array_elements(public.seo_search_updates(current_setting('test.project')::uuid) -> 'updates') AS u
  WHERE u ->> 'id' = current_setting('test.update2')), 'null'::jsonb, 'an update without an assessment has none');
SELECT is(public.seo_search_update(current_setting('test.project')::uuid, current_setting('test.update')::uuid) #>> '{assessment,outcome}', 'mixed',
  'the detail shows this project''s assessment');
SELECT is(public.seo_search_update(current_setting('test.project')::uuid, current_setting('test.update')::uuid) #>> '{assessment,result,contributors,pages,0,label}',
  'https://u.example/p?token=***', 'masked');
SELECT is(jsonb_array_length(public.seo_search_update(current_setting('test.project')::uuid, current_setting('test.update')::uuid) -> 'revisions'), 2,
  'revisions are listed');
SELECT is(jsonb_array_length(public.seo_search_update(current_setting('test.project')::uuid, current_setting('test.update')::uuid) -> 'recovery'), 2,
  'decisions are listed');
SELECT is(pg_temp.errcode('SELECT result FROM public.seo_update_assessments'), '42501', 'the raw result is not readable');
SELECT is(pg_temp.errcode('SELECT generation FROM public.seo_update_assessments'), '42501', 'the generation is not readable');
SELECT is(pg_temp.errcode('SELECT updated_by FROM public.seo_recovery_items'), '42501', 'who decided is not readable as a user id');
SELECT is(public.seo_search_updates(current_setting('test.project_b')::uuid) ->> 'status', 'not_found', 'another organization''s project is not found');
SELECT is(public.seo_search_update(current_setting('test.project_b')::uuid, current_setting('test.update')::uuid) ->> 'status', 'not_found',
  'nor its update detail');
SELECT is((SELECT count(*)::integer FROM public.seo_update_assessments WHERE project_id = current_setting('test.project_b')::uuid), 0,
  'RLS hides the other organization''s assessment of the same update');
SELECT is((SELECT count(*)::integer FROM public.seo_recovery_items WHERE project_id = current_setting('test.project_b')::uuid), 0,
  'and its decisions');
SELECT set_config('request.jwt.claims', '{"sub":"clerk_u_b","role":"authenticated"}', true);
SELECT is((SELECT count(*)::integer FROM public.seo_update_assessments WHERE project_id = current_setting('test.project')::uuid), 0,
  'organization B cannot read A''s assessment');
SELECT is((SELECT outcome FROM public.seo_update_assessments WHERE project_id = current_setting('test.project_b')::uuid), 'improvement',
  'B reads its own');
SELECT is((SELECT count(*)::integer FROM public.seo_recovery_items WHERE project_id = current_setting('test.project')::uuid), 0,
  'nor A''s decisions');
SELECT is((SELECT count(*)::integer FROM public.search_updates WHERE id = current_setting('test.update')::uuid), 1,
  'the official update itself is shared (it holds no tenant data)');
SELECT is(pg_temp.errcode('UPDATE public.search_updates SET title = ''Changed'''), '42501', 'nobody but the ingestion changes an update');
RESET ROLE;
SET LOCAL ROLE anon;
SELECT is(pg_temp.errcode('SELECT id FROM public.search_updates LIMIT 1'), '42501', 'anonymous callers read nothing');
SELECT is(pg_temp.errcode(format('SELECT public.seo_search_updates(%L)', current_setting('test.project'))), '42501', 'nor call the reads');
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
