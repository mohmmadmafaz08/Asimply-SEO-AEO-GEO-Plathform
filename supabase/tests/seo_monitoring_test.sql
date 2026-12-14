BEGIN;

SELECT * FROM no_plan();

-- M7: continuous Search Console monitoring. Settings validation and role re-checks, the scheduler's due list and
-- limits, event storage (deduplication by fingerprint, occurrences, clearing, re-detection), status history and its
-- append-only guarantee, task links, monitored pages and keyword groups under RLS, engine inputs (unfetched days are
-- unavailable, never zero), investigation evidence, member reads (masked, no raw URL or evidence) and tenant isolation.
-- Every service_role assertion filters by this test's own projects (real development data lives beside it).

CREATE FUNCTION pg_temp.errcode(p_sql text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE p_sql;
  RETURN 'none';
EXCEPTION WHEN others THEN
  RETURN SQLSTATE;
END;
$$;
CREATE FUNCTION pg_temp.h(p_value text) RETURNS bytea LANGUAGE sql AS $$ SELECT sha256(convert_to(p_value, 'UTF8')) $$;
CREATE FUNCTION pg_temp.hx(p_value text) RETURNS text LANGUAGE sql AS $$ SELECT encode(sha256(convert_to(p_value, 'UTF8')), 'hex') $$;
-- One detected item for seo_store_monitoring.
CREATE FUNCTION pg_temp.item(p_fp text, p_as_of date, p_page text DEFAULT NULL) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('fingerprint', pg_temp.hx(p_fp), 'rule_version', 'monitor-v1', 'scope', CASE WHEN p_page IS NULL THEN 'site' ELSE 'page' END,
    'metric', 'clicks', 'direction', 'decline', 'subject_key', CASE WHEN p_page IS NOT NULL THEN pg_temp.hx(p_page) END,
    'subject_page', p_page, 'monitored', false, 'severity', 'high', 'severity_basis', 'Clicks fell 60% (at least 50%).',
    'persistence', 'this_week', 'current_start', p_as_of - 6, 'current_end', p_as_of, 'baseline_start', p_as_of - 13,
    'baseline_end', p_as_of - 7, 'previous_value', 100, 'current_value', 40, 'absolute_change', -60, 'relative_change', -0.6,
    'days_consistent', 6, 'data_as_of', p_as_of,
    'evidence', jsonb_build_object('pages', jsonb_build_array(jsonb_build_object('label', 'https://m.example/x?token=secret'))));
$$;
DO $$
DECLARE fn regprocedure;
BEGIN
  FOR fn IN SELECT p.oid::regprocedure FROM pg_proc p WHERE p.pronamespace = pg_my_temp_schema() LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role, authenticated, anon', fn);
  END LOOP;
END $$;

-- Tenants: A (owner clerk_m_a, viewer clerk_m_v, editor clerk_m_e), B (owner clerk_m_b) -----------------------------
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"clerk_m_a","role":"authenticated"}', true);
SELECT set_config('test.org', public.create_organization('Monitoring Org', 'Agency')::text, true);
WITH p AS (INSERT INTO public.projects (organization_id, name, domain, normalized_url, verification_method)
  VALUES (current_setting('test.org')::uuid, 'Monitored site', 'm.example', 'https://m.example/', 'html_meta') RETURNING id)
SELECT set_config('test.project', (SELECT id::text FROM p), true);
SELECT set_config('request.jwt.claims', '{"sub":"clerk_m_b","role":"authenticated"}', true);
SELECT set_config('test.org_b', public.create_organization('Other Monitoring Org', 'SMB')::text, true);
WITH p AS (INSERT INTO public.projects (organization_id, name, domain, normalized_url, verification_method)
  VALUES (current_setting('test.org_b')::uuid, 'Other site', 'mo.example', 'https://mo.example/', 'html_meta') RETURNING id)
SELECT set_config('test.project_b', (SELECT id::text FROM p), true);

RESET ROLE;
INSERT INTO public.organization_members (organization_id, user_id, role) VALUES
  (current_setting('test.org')::uuid, 'clerk_m_v', 'viewer'), (current_setting('test.org')::uuid, 'clerk_m_e', 'editor');
UPDATE public.projects SET verification_status = 'verified', verified_at = now()
WHERE id IN (current_setting('test.project')::uuid, current_setting('test.project_b')::uuid);

SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
INSERT INTO public.gsc_connections (project_id, organization_id, status, property_url, property_type, permission_level,
  refresh_token_ciphertext, refresh_token_nonce, key_version, connected_by, property_selected_at)
VALUES (current_setting('test.project')::uuid, current_setting('test.org')::uuid, 'active', 'sc-domain:m.example', 'domain', 'siteOwner',
  '\x0102030405'::bytea, '\x000102030405060708090a0b'::bytea, 1, 'clerk_m_a', now()),
  (current_setting('test.project_b')::uuid, current_setting('test.org_b')::uuid, 'active', 'sc-domain:mo.example', 'domain', 'siteOwner',
  '\x0102030405'::bytea, '\x000102030405060708090a0b'::bytea, 1, 'clerk_m_b', now());

-- Writers are service_role only ---------------------------------------------------------------------------------------
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"clerk_m_a","role":"authenticated"}', true);
SELECT is(pg_temp.errcode(format('SELECT public.seo_save_monitoring(%L, true, %L, %L, %L)', current_setting('test.project'), 'daily', '{}', 'clerk_m_a')),
  '42501', 'members cannot call the settings writer directly');
SELECT is(pg_temp.errcode(format('SELECT public.seo_store_monitoring(%L, %L)', current_setting('test.project'), '{}')), '42501',
  'members cannot store evaluations');
SELECT is(pg_temp.errcode('SELECT * FROM public.seo_monitoring_due(5)'), '42501', 'members cannot read the scheduler list');
SELECT is(pg_temp.errcode(format('SELECT public.seo_monitoring_begin(%L)', current_setting('test.project'))), '42501',
  'members cannot start an evaluation generation');
SELECT is(pg_temp.errcode(format('SELECT public.seo_monitoring_reserve(%L, 120)', current_setting('test.project'))), '42501',
  'members cannot reserve a manual evaluation directly');
SELECT is(pg_temp.errcode(format('SELECT public.seo_monitoring_release(%L, %L)', current_setting('test.project'), gen_random_uuid())), '42501',
  'members cannot release a reservation');
SELECT is(pg_temp.errcode('SELECT project_id FROM public.seo_monitoring_reservations LIMIT 1'), '42501',
  'members cannot read manual evaluation reservations');
SELECT is(pg_temp.errcode(format('SELECT public.seo_monitoring_inputs(%L, %L)', current_setting('test.project'), '2026-11-30')), '42501',
  'members cannot read the engine inputs (raw page URLs)');
SELECT is(pg_temp.errcode(format('SELECT public.seo_event_investigation(%L, %L, NULL, %L, %L, %L, %L)', current_setting('test.project'), 'site',
  '2026-11-24', '2026-11-30', '2026-11-17', '2026-11-23')), '42501', 'members cannot call the investigation loader');
SELECT is(pg_temp.errcode(format('SELECT public.seo_event_ai_evidence(%L, %L)', current_setting('test.project'), gen_random_uuid())), '42501',
  'members cannot call the AI evidence loader');
RESET ROLE;
SET LOCAL ROLE anon;
SELECT is(pg_temp.errcode(format('SELECT public.seo_monitoring_status(%L)', current_setting('test.project'))), '42501', 'anon cannot read monitoring status');
RESET ROLE;

-- Settings ---------------------------------------------------------------------------------------------------------
SET LOCAL ROLE service_role;
SELECT is(pg_temp.errcode(format('SELECT public.seo_save_monitoring(%L, true, %L, %L, %L)', current_setting('test.project'), 'daily', '{}', 'clerk_m_v')),
  'MS001', 'a viewer cannot change monitoring settings (role re-checked in SQL)');
SELECT is(pg_temp.errcode(format('SELECT public.seo_save_monitoring(%L, true, %L, %L, %L)', current_setting('test.project'), 'daily', '{}', 'clerk_m_b')),
  'MS001', 'a member of another organization cannot change them');
SELECT is(pg_temp.errcode(format('SELECT public.seo_save_monitoring(%L, true, %L, %L, %L)', current_setting('test.project'), 'hourly', '{}', 'clerk_m_a')),
  '22023', 'an unknown frequency is refused');
SELECT is(pg_temp.errcode(format('SELECT public.seo_save_monitoring(%L, true, %L, %L, %L)', current_setting('test.project'), 'daily',
  '{"change_ratio": 0.01}', 'clerk_m_a')), '22023', 'a threshold below its bound is refused');
SELECT is(pg_temp.errcode(format('SELECT public.seo_save_monitoring(%L, true, %L, %L, %L)', current_setting('test.project'), 'daily',
  '{"unknown_key": 3}', 'clerk_m_a')), '22023', 'an unknown threshold is refused');
SELECT is(public.seo_save_monitoring(current_setting('test.project')::uuid, true, 'weekly', '{"change_ratio": 0.3, "site_min_clicks": 10}', 'clerk_m_e') ->> 'frequency',
  'weekly', 'an editor saves settings within bounds');

-- Scheduler -----------------------------------------------------------------------------------------------------------
SELECT ok(EXISTS (SELECT 1 FROM public.seo_monitoring_due(50) WHERE project_id = current_setting('test.project')::uuid),
  'a connected, verified, enabled project without recent runs is due');
SELECT is(public.seo_create_sync_run(current_setting('test.project')::uuid, 'asimply', 'scheduled') ->> 'created', 'true',
  'the scheduler creates a run with the scheduled trigger');
SELECT ok(NOT EXISTS (SELECT 1 FROM public.seo_monitoring_due(50) WHERE project_id = current_setting('test.project')::uuid),
  'a project with an active run is not due (no duplicate jobs)');
UPDATE public.gsc_sync_runs SET status = 'failed', finished_at = now(), error_code = 'GOOGLE_UNAVAILABLE'
WHERE project_id = current_setting('test.project')::uuid;
SELECT ok(NOT EXISTS (SELECT 1 FROM public.seo_monitoring_due(50) WHERE project_id = current_setting('test.project')::uuid),
  'a failed scheduled run waits a full interval (no retry storm)');
UPDATE public.gsc_sync_runs SET created_at = now() - interval '7 days' WHERE project_id = current_setting('test.project')::uuid;
SELECT ok(EXISTS (SELECT 1 FROM public.seo_monitoring_due(50) WHERE project_id = current_setting('test.project')::uuid),
  'due again after the weekly interval');
SELECT public.seo_save_monitoring(current_setting('test.project')::uuid, false, 'weekly', '{}', 'clerk_m_a');
SELECT ok(NOT EXISTS (SELECT 1 FROM public.seo_monitoring_due(50) WHERE project_id = current_setting('test.project')::uuid),
  'a disabled schedule is never due');
SELECT public.seo_save_monitoring(current_setting('test.project')::uuid, true, 'daily', '{}', 'clerk_m_a');
UPDATE public.gsc_connections SET status = 'reauth_required', refresh_token_ciphertext = NULL, refresh_token_nonce = NULL, key_version = NULL
WHERE project_id = current_setting('test.project')::uuid;
SELECT ok(NOT EXISTS (SELECT 1 FROM public.seo_monitoring_due(50) WHERE project_id = current_setting('test.project')::uuid),
  'a connection that needs reauthorization is never scheduled');
UPDATE public.gsc_connections SET status = 'active', refresh_token_ciphertext = '\x0102030405'::bytea,
  refresh_token_nonce = '\x000102030405060708090a0b'::bytea, key_version = 1 WHERE project_id = current_setting('test.project')::uuid;
INSERT INTO public.gsc_sync_runs (project_id, organization_id, connection_id, trigger, status, requested_by, created_at, finished_at, error_code)
SELECT current_setting('test.project')::uuid, current_setting('test.org')::uuid, c.id, 'manual', 'failed', 'clerk_m_a', now() - interval '1 hour', now(), 'GOOGLE_UNAVAILABLE'
FROM public.gsc_connections AS c, generate_series(1, 12) WHERE c.project_id = current_setting('test.project')::uuid;
SELECT ok(NOT EXISTS (SELECT 1 FROM public.seo_monitoring_due(50) WHERE project_id = current_setting('test.project')::uuid),
  'the per-project limit (12 runs in 24 hours) stops scheduling');
DELETE FROM public.gsc_sync_runs WHERE project_id = current_setting('test.project')::uuid;
-- The organization limit holds where runs are created, not only in the due list.
INSERT INTO public.gsc_sync_runs (project_id, organization_id, connection_id, trigger, status, requested_by, created_at, finished_at, error_code)
SELECT current_setting('test.project')::uuid, current_setting('test.org')::uuid, c.id, 'scheduled', 'failed', 'asimply', now() - interval '2 hours', now(), 'GOOGLE_UNAVAILABLE'
FROM public.gsc_connections AS c, generate_series(1, 10) WHERE c.project_id = current_setting('test.project')::uuid;
SELECT is(pg_temp.errcode(format('SELECT public.seo_create_sync_run(%L, %L, %L)', current_setting('test.project'), 'asimply', 'scheduled')), 'SL002',
  'seo_create_sync_run refuses an 11th scheduled run in the organization within 24 hours');
SELECT is(public.seo_create_sync_run(current_setting('test.project')::uuid, 'clerk_m_a', 'manual') ->> 'created', 'true',
  'a manual synchronization is not counted against the scheduled organization limit');
DELETE FROM public.gsc_sync_runs WHERE project_id = current_setting('test.project')::uuid;
SELECT is((SELECT count(*)::integer FROM public.seo_monitoring_due(500) WHERE project_id IN (current_setting('test.project')::uuid,
  current_setting('test.project_b')::uuid)), 2, 'both test projects are due; the limit is clamped');

-- Engine inputs: unfetched days are unavailable, not zero ---------------------------------------------------------------
INSERT INTO public.gsc_fetched_days (project_id, organization_id, search_type, dimension_set, date, rows)
SELECT current_setting('test.project')::uuid, current_setting('test.org')::uuid, 'web', ds, d::date, 1
FROM generate_series('2026-10-06'::date, '2026-11-29'::date, interval '1 day') AS d, unnest(array['date', 'query', 'page', 'query_page']) AS ds;
INSERT INTO public.gsc_daily_totals (project_id, organization_id, search_type, date, clicks, impressions, position)
SELECT current_setting('test.project')::uuid, current_setting('test.org')::uuid, 'web', d::date,
  CASE WHEN d < '2026-11-24' THEN 20 ELSE 5 END, 400, 3.0
FROM generate_series('2026-10-06'::date, '2026-11-29'::date, interval '1 day') AS d;
INSERT INTO public.gsc_dimension_daily (project_id, organization_id, search_type, dimension, date, key, key2, page_key_hash, clicks, impressions, position)
SELECT current_setting('test.project')::uuid, current_setting('test.org')::uuid, 'web', v.dim, d::date, v.k, v.k2, v.pk,
  CASE WHEN d < '2026-11-24' THEN v.c ELSE v.c / 4 END, 200, 3.0
FROM generate_series('2026-11-10'::date, '2026-11-29'::date, interval '1 day') AS d, (VALUES
  ('query', 'buy widgets', NULL, NULL::bytea, 16),
  ('page', 'https://m.example/widgets?session=abc', NULL, pg_temp.h('https://m.example/widgets'), 16),
  ('query_page', 'buy widgets', 'https://m.example/widgets?session=abc', pg_temp.h('https://m.example/widgets'), 16),
  ('device', 'MOBILE', NULL, NULL, 12), ('country', 'ind', NULL, NULL, 12)) AS v(dim, k, k2, pk, c);

SELECT is(jsonb_array_length(public.seo_monitoring_inputs(current_setting('test.project')::uuid, '2026-11-30') -> 'site'), 56,
  'inputs cover 56 days');
SELECT is((SELECT d FROM jsonb_array_elements(public.seo_monitoring_inputs(current_setting('test.project')::uuid, '2026-11-30') -> 'site') AS d
   WHERE d ->> 'date' = '2026-11-30'), '{"date": "2026-11-30", "clicks": null, "fetched": false, "position": null, "impressions": null}'::jsonb,
  'a day that was not fetched has no values (never zero)');
SELECT ok((SELECT bool_or(s ->> 'query' = 'buy widgets') FROM jsonb_array_elements(public.seo_monitoring_inputs(current_setting('test.project')::uuid, '2026-11-29') -> 'subjects') AS s),
  'top queries are subjects');
SELECT is((SELECT s ->> 'key' FROM jsonb_array_elements(public.seo_monitoring_inputs(current_setting('test.project')::uuid, '2026-11-29') -> 'subjects') AS s
   WHERE s ->> 'scope' = 'page'), pg_temp.hx('https://m.example/widgets'), 'pages are keyed by the normalized page key');

-- Investigation: contributors, devices, countries; masked labels
SELECT is((public.seo_event_investigation(current_setting('test.project')::uuid, 'site', NULL, '2026-11-24', '2026-11-29', '2026-11-17', '2026-11-22')
  -> 'pages' -> 0 ->> 'side'), 'decline', 'the declining page is a contributor');
SELECT is((public.seo_event_investigation(current_setting('test.project')::uuid, 'site', NULL, '2026-11-24', '2026-11-29', '2026-11-17', '2026-11-22')
  -> 'pages' -> 0 ->> 'label'), 'https://m.example/widgets?session=***', 'contributor page labels are masked');
SELECT is((public.seo_event_investigation(current_setting('test.project')::uuid, 'site', NULL, '2026-11-24', '2026-11-29', '2026-11-17', '2026-11-22')
  -> 'devices' -> 0 -> 'previous' ->> 'clicks')::integer, 72, 'device deltas are computed for equal periods');
SELECT is((public.seo_event_investigation(current_setting('test.project')::uuid, 'page', pg_temp.h('https://m.example/widgets'), '2026-11-24', '2026-11-29',
  '2026-11-17', '2026-11-22') -> 'queries' -> 0 ->> 'label'), 'buy widgets', 'a page event lists the queries of that page');

-- Event storage --------------------------------------------------------------------------------------------------------
SELECT is(public.seo_store_monitoring(current_setting('test.project')::uuid, jsonb_build_object(
  'generation', public.seo_monitoring_begin(current_setting('test.project')::uuid), 'state', jsonb_build_object('rule_version', 'monitor-v1', 'outcome', 'evaluated', 'data_through', '2026-11-29', 'subjects_evaluated', 3),
  'detected', jsonb_build_array(pg_temp.item('site-clicks', '2026-11-29'), pg_temp.item('page-clicks', '2026-11-29', 'https://m.example/x?token=secret')),
  'evaluated', jsonb_build_array(pg_temp.hx('site-clicks'), pg_temp.hx('page-clicks')))),
  '{"opened": 2, "updated": 0, "cleared": 0}'::jsonb, 'two events open');
SELECT is(public.seo_store_monitoring(current_setting('test.project')::uuid, jsonb_build_object(
  'generation', public.seo_monitoring_begin(current_setting('test.project')::uuid), 'state', jsonb_build_object('rule_version', 'monitor-v1', 'outcome', 'evaluated', 'data_through', '2026-11-30'),
  'detected', jsonb_build_array(pg_temp.item('site-clicks', '2026-11-30')), 'evaluated', jsonb_build_array(pg_temp.hx('site-clicks')))),
  '{"opened": 0, "updated": 1, "cleared": 0}'::jsonb, 'the same ongoing change updates its event (no repeated alert)');
SELECT is((SELECT occurrences FROM public.seo_performance_events WHERE project_id = current_setting('test.project')::uuid AND fingerprint = pg_temp.h('site-clicks')),
  2, 'occurrences count the new data day');
SELECT public.seo_store_monitoring(current_setting('test.project')::uuid, jsonb_build_object(
  'generation', public.seo_monitoring_begin(current_setting('test.project')::uuid), 'state', jsonb_build_object('rule_version', 'monitor-v1', 'outcome', 'evaluated', 'data_through', '2026-11-30'),
  'detected', jsonb_build_array(pg_temp.item('site-clicks', '2026-11-30')), 'evaluated', jsonb_build_array(pg_temp.hx('site-clicks'))));
SELECT is((SELECT occurrences FROM public.seo_performance_events WHERE project_id = current_setting('test.project')::uuid AND fingerprint = pg_temp.h('site-clicks')),
  2, 're-evaluating the same data does not count again');
SELECT is((SELECT condition FROM public.seo_performance_events WHERE project_id = current_setting('test.project')::uuid AND fingerprint = pg_temp.h('page-clicks')),
  'active', 'an event not evaluated (incomplete data) is left active');
SELECT is(public.seo_store_monitoring(current_setting('test.project')::uuid, jsonb_build_object(
  'generation', public.seo_monitoring_begin(current_setting('test.project')::uuid), 'state', jsonb_build_object('rule_version', 'monitor-v1', 'outcome', 'evaluated', 'data_through', '2026-12-01'),
  'detected', '[]'::jsonb, 'evaluated', jsonb_build_array(pg_temp.hx('page-clicks')))) ->> 'cleared', '1',
  'an event evaluated on complete data and not detected clears');
SELECT public.seo_store_monitoring(current_setting('test.project')::uuid, jsonb_build_object(
  'generation', public.seo_monitoring_begin(current_setting('test.project')::uuid), 'state', jsonb_build_object('rule_version', 'monitor-v1', 'outcome', 'evaluated', 'data_through', '2026-12-08'),
  'detected', jsonb_build_array(pg_temp.item('page-clicks', '2026-12-08', 'https://m.example/x?token=secret')), 'evaluated', jsonb_build_array(pg_temp.hx('page-clicks'))));
SELECT is((SELECT string_agg(condition, ',' ORDER BY first_detected_at, condition) FROM public.seo_performance_events
   WHERE project_id = current_setting('test.project')::uuid AND fingerprint = pg_temp.h('page-clicks')), 'active,cleared',
  'a change that returns after clearing is a new event; the old one stays in history');
SELECT is(pg_temp.errcode(format($q$INSERT INTO public.seo_performance_events (project_id, organization_id, fingerprint, rule_version, scope, metric,
  direction, severity, severity_basis, persistence, current_start, current_end, baseline_start, baseline_end, previous_value, current_value,
  absolute_change, days_consistent, data_as_of) VALUES (%L, %L, %L, 'monitor-v1', 'site', 'clicks', 'decline', 'low', 'x', 'this_week',
  '2026-11-24', '2026-11-30', '2026-11-17', '2026-11-23', 1, 0, -1, 7, '2026-11-30')$q$, current_setting('test.project'), current_setting('test.org'),
  pg_temp.h('site-clicks'))), '23505', 'two active events never share a fingerprint');
SELECT set_config('test.event', (SELECT id::text FROM public.seo_performance_events WHERE project_id = current_setting('test.project')::uuid
  AND fingerprint = pg_temp.h('site-clicks')), true);
SELECT set_config('test.page_event', (SELECT id::text FROM public.seo_performance_events WHERE project_id = current_setting('test.project')::uuid
  AND fingerprint = pg_temp.h('page-clicks') AND condition = 'active'), true);

-- Status and history
SELECT is(pg_temp.errcode(format('SELECT public.seo_event_set_status(%L, %L, %L, %L, NULL)', current_setting('test.project'), current_setting('test.event'),
  'resolved', 'clerk_m_v')), 'MS001', 'a viewer cannot change an alert status');
SELECT is(pg_temp.errcode(format('SELECT public.seo_event_set_status(%L, %L, %L, %L, NULL)', current_setting('test.project_b'), current_setting('test.event'),
  'resolved', 'clerk_m_b')), 'P0002', 'an event is found only in its own project');
SELECT is(pg_temp.errcode(format('SELECT public.seo_event_set_status(%L, %L, %L, %L, NULL)', current_setting('test.project'), current_setting('test.event'),
  'done', 'clerk_m_a')), '22023', 'an unknown status is refused');
SELECT is(public.seo_event_set_status(current_setting('test.project')::uuid, current_setting('test.event')::uuid, 'ignored', 'clerk_m_e', ' Seasonal dip ') ->> 'changed',
  'true', 'an editor ignores an alert');
SELECT is(public.seo_event_set_status(current_setting('test.project')::uuid, current_setting('test.event')::uuid, 'ignored', 'clerk_m_e', NULL) ->> 'changed',
  'false', 'setting the same status records nothing');
SELECT public.seo_store_monitoring(current_setting('test.project')::uuid, jsonb_build_object(
  'generation', public.seo_monitoring_begin(current_setting('test.project')::uuid), 'state', jsonb_build_object('rule_version', 'monitor-v1', 'outcome', 'evaluated', 'data_through', '2026-12-09'),
  'detected', jsonb_build_array(pg_temp.item('site-clicks', '2026-12-09')), 'evaluated', jsonb_build_array(pg_temp.hx('site-clicks'))));
SELECT is((SELECT status FROM public.seo_performance_events WHERE id = current_setting('test.event')::uuid), 'ignored',
  'an ignored alert stays ignored while the change continues');
SELECT is(pg_temp.errcode(format('UPDATE public.seo_performance_event_history SET note = %L WHERE event_id = %L', 'x', current_setting('test.event'))),
  '42501', 'the history is append-only (no update, even for service_role)');
SELECT is(pg_temp.errcode(format('DELETE FROM public.seo_performance_event_history WHERE event_id = %L', current_setting('test.event'))),
  '42501', 'the history is append-only (no delete)');

-- Out-of-order completion: a result never overwrites a newer one (project B, no earlier evaluation) --------------------
SELECT set_config('test.g_old', public.seo_monitoring_begin(current_setting('test.project_b')::uuid)::text, true);
SELECT set_config('test.g_new', public.seo_monitoring_begin(current_setting('test.project_b')::uuid)::text, true);
SELECT ok(current_setting('test.g_new')::bigint > current_setting('test.g_old')::bigint, 'an evaluation that starts later gets a later generation');
SELECT is(public.seo_store_monitoring(current_setting('test.project_b')::uuid, jsonb_build_object('generation', current_setting('test.g_new')::bigint,
  'state', jsonb_build_object('rule_version', 'monitor-v1', 'outcome', 'evaluated', 'data_through', '2026-12-02'),
  'detected', jsonb_build_array(pg_temp.item('race-site', '2026-12-02')), 'evaluated', jsonb_build_array(pg_temp.hx('race-site')))),
  '{"opened": 1, "updated": 0, "cleared": 0}'::jsonb, 'the evaluation that started later finishes first and is stored');
SELECT is(public.seo_store_monitoring(current_setting('test.project_b')::uuid, jsonb_build_object('generation', current_setting('test.g_old')::bigint,
  'state', jsonb_build_object('rule_version', 'monitor-v1', 'outcome', 'evaluated', 'data_through', '2026-12-01'),
  'detected', jsonb_build_array(jsonb_set(pg_temp.item('race-site', '2026-12-01'), '{severity}', '"low"')),
  'evaluated', jsonb_build_array(pg_temp.hx('race-site')))),
  '{"opened": 0, "updated": 0, "cleared": 0, "stale": true}'::jsonb, 'the evaluation that started earlier and finishes last is refused as stale');
SELECT is((SELECT severity || ' ' || data_as_of || ' ' || occurrences FROM public.seo_performance_events
   WHERE project_id = current_setting('test.project_b')::uuid AND fingerprint = pg_temp.h('race-site')), 'high 2026-12-02 1',
  'the stale result changed neither the evidence nor the occurrences');
SELECT is((SELECT data_through::text || ' ' || (generation = current_setting('test.g_new')::bigint) FROM public.seo_monitoring_state
   WHERE project_id = current_setting('test.project_b')::uuid), '2026-12-02 true', 'the monitoring state did not regress');
SELECT is(public.seo_store_monitoring(current_setting('test.project_b')::uuid, jsonb_build_object('generation', current_setting('test.g_old')::bigint,
  'state', jsonb_build_object('rule_version', 'monitor-v1', 'outcome', 'evaluated', 'data_through', '2026-12-02'),
  'detected', '[]'::jsonb, 'evaluated', jsonb_build_array(pg_temp.hx('race-site')))) ->> 'stale', 'true',
  'a stale evaluation of the same period cannot clear a newer active alert');
SELECT is((SELECT condition FROM public.seo_performance_events WHERE project_id = current_setting('test.project_b')::uuid
   AND fingerprint = pg_temp.h('race-site')), 'active', 'the alert stays active');
SELECT is(public.seo_store_monitoring(current_setting('test.project_b')::uuid, jsonb_build_object(
  'generation', public.seo_monitoring_begin(current_setting('test.project_b')::uuid),
  'state', jsonb_build_object('rule_version', 'monitor-v1', 'outcome', 'evaluated', 'data_through', '2026-12-02', 'thresholds', '{"change_ratio": 0.3}'::jsonb),
  'detected', jsonb_build_array(jsonb_set(pg_temp.item('race-site', '2026-12-02'), '{severity}', '"medium"')),
  'evaluated', jsonb_build_array(pg_temp.hx('race-site')))),
  '{"opened": 0, "updated": 1, "cleared": 0}'::jsonb, 'a later re-evaluation of the same data (here with changed settings) is stored');
SELECT is((SELECT severity || ' ' || occurrences FROM public.seo_performance_events WHERE project_id = current_setting('test.project_b')::uuid
   AND fingerprint = pg_temp.h('race-site')), 'medium 1', 'it replaces the evidence without counting the same data day again');
SELECT is(public.seo_store_monitoring(current_setting('test.project_b')::uuid, jsonb_build_object(
  'generation', public.seo_monitoring_begin(current_setting('test.project_b')::uuid),
  'state', jsonb_build_object('rule_version', 'monitor-v1', 'outcome', 'evaluated', 'data_through', '2026-12-01'),
  'detected', jsonb_build_array(pg_temp.item('race-site', '2026-12-01')), 'evaluated', jsonb_build_array(pg_temp.hx('race-site')))) ->> 'stale', 'true',
  'a result on older data than the stored one is refused, even when it started later');
SELECT is(pg_temp.errcode(format('SELECT public.seo_store_monitoring(%L, %L)', current_setting('test.project_b'),
  '{"state": {"rule_version": "monitor-v1", "outcome": "no_data"}, "detected": [], "evaluated": []}')), '22023',
  'an evaluation without a generation is refused');

-- Manual evaluation: one atomic reservation per interval, released on failure, expiring after a crash -----------------
SELECT is(public.seo_monitoring_reserve(current_setting('test.project_b')::uuid, 120) ->> 'reserved', 'false',
  'a project evaluated moments ago (for example after a synchronization) cannot be re-evaluated yet');
UPDATE public.seo_monitoring_state SET evaluated_at = now() - interval '10 minutes' WHERE project_id = current_setting('test.project_b')::uuid;
SELECT set_config('test.lease', coalesce(public.seo_monitoring_reserve(current_setting('test.project_b')::uuid, 120) ->> 'token', ''), true);
SELECT ok(current_setting('test.lease') <> '', 'the first request reserves the evaluation and receives a token');
SELECT is(public.seo_monitoring_reserve(current_setting('test.project_b')::uuid, 120) ->> 'reserved', 'false', 'a second request within the interval is refused');
SELECT is(public.seo_monitoring_release(current_setting('test.project_b')::uuid, gen_random_uuid()) ->> 'released', 'false',
  'another request''s token cannot release the reservation');
SELECT is(public.seo_monitoring_reserve(current_setting('test.project_b')::uuid, 120) ->> 'reserved', 'false', 'so the reservation still holds');
SELECT is(public.seo_monitoring_release(current_setting('test.project_b')::uuid, current_setting('test.lease')::uuid) ->> 'released', 'true',
  'a failed evaluation releases its own reservation');
SELECT is(public.seo_monitoring_reserve(current_setting('test.project_b')::uuid, 120) ->> 'reserved', 'true', 'after a failure the project can be evaluated again at once');
UPDATE public.seo_monitoring_reservations SET reserved_at = now() - interval '3 minutes' WHERE project_id = current_setting('test.project_b')::uuid;
SELECT is(public.seo_monitoring_reserve(current_setting('test.project_b')::uuid, 120) ->> 'reserved', 'true',
  'a reservation left by a crashed request expires after the interval');
SELECT is(pg_temp.errcode(format('SELECT public.seo_monitoring_reserve(%L, 120)', gen_random_uuid())), 'P0002', 'an unknown project cannot be reserved');

-- Task links: one investigation task per event, deduplicated
SELECT set_config('test.task', public.seo_task_create(current_setting('test.project')::uuid, jsonb_build_object('source', 'performance_event',
  'source_ref', current_setting('test.page_event'), 'title', 'Investigate the click decline on /x', 'action', 'Compare the page before and after.',
  'priority', 'high', 'effort', 'low', 'evidence', '[]'::jsonb, 'verification_method', 'Clicks return to the baseline range.'), 'clerk_m_a') ->> 'id', true);
SELECT is(public.seo_task_create(current_setting('test.project')::uuid, jsonb_build_object('source', 'performance_event',
  'source_ref', current_setting('test.page_event'), 'title', 'Again', 'action', 'Again', 'priority', 'high', 'effort', 'low'), 'clerk_m_a')
  ->> 'id', current_setting('test.task'), 'a second task for the same event returns the existing task');
SELECT is(public.seo_event_task_created(current_setting('test.project')::uuid, current_setting('test.page_event')::uuid, current_setting('test.task')::uuid, 'clerk_m_a')
  ->> 'status', 'investigating', 'creating a task moves a new alert to investigating');
SELECT is(public.seo_event_task_created(current_setting('test.project')::uuid, current_setting('test.page_event')::uuid, current_setting('test.task')::uuid, 'clerk_m_a')
  ->> 'recorded', 'false', 'the task link is recorded once');
SELECT is((SELECT action_type FROM public.seo_tasks WHERE id = current_setting('test.task')::uuid), NULL, 'an event task never writes to the website');
RESET ROLE;

-- Member reads ---------------------------------------------------------------------------------------------------------
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"clerk_m_v","role":"authenticated"}', true);
SELECT is((public.seo_events(current_setting('test.project')::uuid, '{"status": ["new", "investigating", "ignored"]}') ->> 'total')::integer, 3,
  'a viewer lists the open and ignored alerts of the project (a cleared alert nobody reviewed is still listed)');
SELECT is((public.seo_events(current_setting('test.project')::uuid) ->> 'total')::integer, 2, 'the default list shows new and investigating only');
SELECT is(public.seo_event(current_setting('test.project')::uuid, current_setting('test.page_event')::uuid) -> 'event' ->> 'page',
  'https://m.example/x?token=***', 'the event page is masked');
SELECT is(public.seo_event(current_setting('test.project')::uuid, current_setting('test.page_event')::uuid) -> 'event' -> 'evidence' -> 'pages' -> 0 ->> 'label',
  'https://m.example/x?token=***', 'evidence URLs are masked');
SELECT is((SELECT string_agg(h ->> 'kind' || ':' || (h ->> 'actor'), ',' ORDER BY (h ->> 'id')::bigint)
   FROM jsonb_array_elements(public.seo_event(current_setting('test.project')::uuid, current_setting('test.page_event')::uuid) -> 'history') AS h),
  'detected:asimply,task_created:member,status:member', 'history shows who acted as Asimply or a team member, never a user id');
SELECT set_config('request.jwt.claims', '{"sub":"clerk_m_a","role":"authenticated"}', true);
SELECT is((SELECT string_agg(h ->> 'actor', ',' ORDER BY (h ->> 'id')::bigint)
   FROM jsonb_array_elements(public.seo_event(current_setting('test.project')::uuid, current_setting('test.page_event')::uuid) -> 'history') AS h),
  'asimply,you,you', 'the person who acted sees "you"');
SELECT is(pg_temp.errcode('SELECT subject_page FROM public.seo_performance_events LIMIT 1'), '42501', 'the raw page URL is not readable');
SELECT is(pg_temp.errcode('SELECT evidence FROM public.seo_performance_events LIMIT 1'), '42501', 'raw evidence is not readable');
SELECT is(pg_temp.errcode('SELECT actor FROM public.seo_performance_event_history LIMIT 1'), '42501', 'history actor ids are not readable');
SELECT is(pg_temp.errcode('SELECT updated_by FROM public.seo_monitoring_settings LIMIT 1'), '42501', 'who changed settings is not readable');
SELECT is(public.seo_monitoring_status(current_setting('test.project')::uuid) -> 'settings' ->> 'frequency', 'daily', 'members read the schedule');
SELECT is((public.seo_monitoring_status(current_setting('test.project')::uuid) -> 'evaluation' ->> 'data_through'), '2026-12-09',
  'members read the latest evaluation');
SELECT is(pg_temp.errcode(format('UPDATE public.seo_performance_events SET status = %L', 'resolved')), '42501', 'members cannot change events directly');
SELECT is(pg_temp.errcode(format($q$INSERT INTO public.seo_performance_event_history (event_id, project_id, organization_id, kind, actor)
  VALUES (%L, %L, %L, 'status', 'clerk_m_a')$q$, current_setting('test.event'), current_setting('test.project'), current_setting('test.org'))), '42501',
  'members cannot write history');

-- Tenant B sees nothing of A
SELECT set_config('request.jwt.claims', '{"sub":"clerk_m_b","role":"authenticated"}', true);
SELECT is(public.seo_events(current_setting('test.project')::uuid) ->> 'status', 'not_found', 'another tenant cannot list the alerts');
SELECT is(public.seo_event(current_setting('test.project')::uuid, current_setting('test.event')::uuid) ->> 'status', 'not_found', 'another tenant cannot open an alert');
SELECT is(public.seo_monitoring_status(current_setting('test.project')::uuid) ->> 'status', 'not_found', 'another tenant cannot read the status');
SELECT is(public.seo_monitored(current_setting('test.project')::uuid, '2026-11-01', '2026-11-28') ->> 'status', 'not_found',
  'another tenant cannot read monitored keywords and pages');
SELECT is((SELECT count(*)::integer FROM public.seo_performance_events WHERE project_id = current_setting('test.project')::uuid), 0, 'RLS hides events');
SELECT is((SELECT count(*)::integer FROM public.seo_performance_event_history WHERE project_id = current_setting('test.project')::uuid), 0, 'RLS hides history');
SELECT is((SELECT count(*)::integer FROM public.seo_monitoring_state WHERE project_id = current_setting('test.project')::uuid), 0, 'RLS hides evaluations');
SELECT is((SELECT count(*)::integer FROM public.seo_monitoring_settings WHERE project_id = current_setting('test.project')::uuid), 0, 'RLS hides settings');
SELECT is(pg_temp.errcode(format('INSERT INTO public.seo_monitored_pages (project_id, organization_id, page_key) VALUES (%L, %L, %L)',
  current_setting('test.project'), current_setting('test.org'), pg_temp.h('https://m.example/a'))), '42501', 'another tenant cannot monitor A''s pages');

-- Monitored pages and keyword groups (editors, under RLS) ----------------------------------------------------------------
SELECT set_config('request.jwt.claims', '{"sub":"clerk_m_v","role":"authenticated"}', true);
SELECT is(pg_temp.errcode(format('INSERT INTO public.seo_monitored_pages (project_id, organization_id, page_key) VALUES (%L, %L, %L)',
  current_setting('test.project'), current_setting('test.org'), pg_temp.h('https://m.example/a'))), '42501', 'a viewer cannot monitor a page');
SELECT set_config('request.jwt.claims', '{"sub":"clerk_m_e","role":"authenticated"}', true);
INSERT INTO public.seo_monitored_pages (project_id, organization_id, page_key)
VALUES (current_setting('test.project')::uuid, current_setting('test.org')::uuid, pg_temp.h('https://m.example/widgets'));
SELECT is((public.seo_monitored(current_setting('test.project')::uuid, '2026-11-24', '2026-11-29', '2026-11-17', '2026-11-22') -> 'pages' -> 0 ->> 'page'),
  'https://m.example/widgets?session=***', 'a monitored page is shown by its masked address');
SELECT is((public.seo_monitored(current_setting('test.project')::uuid, '2026-11-24', '2026-11-29', '2026-11-17', '2026-11-22') -> 'pages' -> 0 -> 'previous' ->> 'clicks')::integer,
  96, 'with its metrics for the comparison range');
SELECT is(pg_temp.errcode(format('INSERT INTO public.seo_monitored_pages (project_id, organization_id, page_key) VALUES (%L, %L, %L)',
  current_setting('test.project'), current_setting('test.org'), pg_temp.h('https://m.example/widgets'))), '23505', 'a page is monitored once');
INSERT INTO public.seo_saved_keywords (project_id, organization_id, keyword, source)
VALUES (current_setting('test.project')::uuid, current_setting('test.org')::uuid, 'buy widgets', 'search_console');
UPDATE public.seo_saved_keywords SET topic_group = 'Widgets', target_page_key = pg_temp.h('https://m.example/widgets')
WHERE project_id = current_setting('test.project')::uuid;
SELECT is((public.seo_monitored(current_setting('test.project')::uuid, '2026-11-24', '2026-11-29') -> 'keywords' -> 0 ->> 'topic_group'), 'Widgets',
  'an editor groups a keyword');
SELECT is((public.seo_monitored(current_setting('test.project')::uuid, '2026-11-24', '2026-11-29') -> 'keywords' -> 0 ->> 'target_page'),
  'https://m.example/widgets?session=***', 'and sets its target page');
SELECT is((public.seo_monitored(current_setting('test.project')::uuid, '2026-11-24', '2026-11-29') -> 'keywords' -> 0 -> 'top_page' ->> 'page_key'),
  pg_temp.hx('https://m.example/widgets'), 'the observed top landing page comes from Search Console');
SELECT is(pg_temp.errcode(format('UPDATE public.seo_saved_keywords SET topic_group = %L WHERE project_id = %L', '<b>x</b>', current_setting('test.project'))),
  '23514', 'a topic group with markup is refused');
SELECT is(pg_temp.errcode(format('UPDATE public.seo_saved_keywords SET topic_group = %L WHERE project_id = %L', ' padded ', current_setting('test.project'))),
  '23514', 'a topic group must be trimmed');
SELECT is(pg_temp.errcode(format('UPDATE public.seo_saved_keywords SET keyword = %L WHERE project_id = %L', 'other', current_setting('test.project'))),
  '42501', 'the keyword itself stays immutable');
SELECT set_config('request.jwt.claims', '{"sub":"clerk_m_v","role":"authenticated"}', true);
UPDATE public.seo_saved_keywords SET topic_group = 'Viewer group' WHERE project_id = current_setting('test.project')::uuid;
SELECT is((public.seo_monitored(current_setting('test.project')::uuid, '2026-11-24', '2026-11-29') -> 'keywords' -> 0 ->> 'topic_group'), 'Widgets',
  'a viewer cannot regroup keywords (RLS)');
DELETE FROM public.seo_monitored_pages WHERE project_id = current_setting('test.project')::uuid;
SELECT is((jsonb_array_length(public.seo_monitored(current_setting('test.project')::uuid, '2026-11-24', '2026-11-29') -> 'pages')), 1,
  'a viewer cannot stop monitoring a page');
RESET ROLE;

-- Limit: 50 monitored pages per project
INSERT INTO public.seo_monitored_pages (project_id, organization_id, page_key, created_by)
SELECT current_setting('test.project')::uuid, current_setting('test.org')::uuid, pg_temp.h('https://m.example/p' || n), 'clerk_m_e'
FROM generate_series(1, 49) AS n;
SELECT is(pg_temp.errcode(format($q$INSERT INTO public.seo_monitored_pages (project_id, organization_id, page_key, created_by) VALUES (%L, %L, %L, 'clerk_m_e')$q$,
  current_setting('test.project'), current_setting('test.org'), pg_temp.h('https://m.example/p51'))), 'ML001', 'at most 50 monitored pages per project');

SELECT * FROM finish();
ROLLBACK;
