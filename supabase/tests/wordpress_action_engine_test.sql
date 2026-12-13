BEGIN;

SELECT * FROM no_plan();

-- M6 WordPress action engine: browser roles have no access; roles checked in every function; approvals bound to the
-- exact revision (a new proposal invalidates them) and re-checked before every write attempt; one write in flight per
-- task; uncertain writes never marked failed; daily limits per site; rollback only of what Asimply applied; append-only
-- history; tenant isolation. Every service-role assertion filters by this test's own organizations or projects.

CREATE FUNCTION pg_temp.errcode(p_sql text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE p_sql;
  RETURN 'none';
EXCEPTION WHEN others THEN
  RETURN SQLSTATE;
END;
$$;
CREATE FUNCTION pg_temp.s(p_name text) RETURNS uuid LANGUAGE sql AS $$ SELECT current_setting('test.' || p_name)::uuid $$;
CREATE FUNCTION pg_temp.proposal(p_conn uuid, p_before text, p_value text, p_object bigint DEFAULT 42) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('connection_id', p_conn, 'object_type', 'page', 'object_id', p_object, 'before_value', p_before,
    'before_hash', encode(sha256(convert_to(p_before, 'UTF8')), 'hex'), 'proposed_value', p_value, 'warnings', '[]'::jsonb)
$$;
CREATE FUNCTION pg_temp.task(p_project uuid, p_page text, p_kind text DEFAULT 'set_meta_description') RETURNS uuid LANGUAGE sql AS $$
  SELECT (public.seo_task_create(p_project, jsonb_build_object('source', 'manual', 'title', 'Improve the description', 'action', 'Write it',
    'priority', 'medium', 'action_type', p_kind, 'page_key', encode(sha256(convert_to(p_page, 'UTF8')), 'hex'),
    'target_url', 'https://wa.example/' || p_page || '/'), 'clerk_wa_owner') ->> 'id')::uuid
$$;
CREATE FUNCTION pg_temp.ex(p_task uuid) RETURNS public.seo_task_executions LANGUAGE sql AS $$
  SELECT * FROM public.seo_task_executions WHERE task_id = p_task
$$;
CREATE FUNCTION pg_temp.status(p_task uuid) RETURNS text LANGUAGE sql AS $$ SELECT status FROM public.seo_tasks WHERE id = p_task $$;
DO $$
DECLARE fn regprocedure;
BEGIN
  FOR fn IN SELECT p.oid::regprocedure FROM pg_proc p WHERE p.pronamespace = pg_my_temp_schema() LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role, authenticated, anon', fn);
  END LOOP;
END $$;

-- Tenants: organization A (owner, admin, editor, viewer; projects A1, A2), organization B (owner; project B1) ---------
SELECT set_config('test.org_a', gen_random_uuid()::text, true);
SELECT set_config('test.org_b', gen_random_uuid()::text, true);
SELECT set_config('test.a1', gen_random_uuid()::text, true);
SELECT set_config('test.a2', gen_random_uuid()::text, true);
SELECT set_config('test.b1', gen_random_uuid()::text, true);
SELECT set_config('test.conn', gen_random_uuid()::text, true);
SELECT set_config('test.conn_b', gen_random_uuid()::text, true);
INSERT INTO public.organizations (id, name, company_type, created_by) VALUES
  (pg_temp.s('org_a'), 'WA Org A', 'Agency', 'clerk_wa_owner'), (pg_temp.s('org_b'), 'WA Org B', 'SMB', 'clerk_wa_b');
INSERT INTO public.organization_members (organization_id, user_id, role) VALUES
  (pg_temp.s('org_a'), 'clerk_wa_owner', 'owner'), (pg_temp.s('org_a'), 'clerk_wa_admin', 'admin'),
  (pg_temp.s('org_a'), 'clerk_wa_editor', 'editor'), (pg_temp.s('org_a'), 'clerk_wa_viewer', 'viewer'),
  (pg_temp.s('org_b'), 'clerk_wa_b', 'owner');
INSERT INTO public.projects (id, organization_id, name, domain, normalized_url, verification_method, verification_status, verified_at) VALUES
  (pg_temp.s('a1'), pg_temp.s('org_a'), 'A1', 'wa.example', 'https://wa.example/', 'html_meta', 'verified', now()),
  (pg_temp.s('a2'), pg_temp.s('org_a'), 'A2', 'wa2.example', 'https://wa2.example/', 'html_meta', 'verified', now()),
  (pg_temp.s('b1'), pg_temp.s('org_b'), 'B1', 'wb.example', 'https://wb.example/', 'html_meta', 'verified', now());

-- Browser roles: no table or function access ---------------------------------------------------------------------
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"clerk_wa_owner","role":"authenticated"}', true);
SELECT is(pg_temp.errcode(format('SELECT count(*) FROM public.%I', t)), '42501', format('authenticated cannot read %s', t))
FROM unnest(ARRAY['wp_connections', 'seo_task_executions', 'wp_write_operations']) AS t;
SELECT is(pg_temp.errcode(format('SELECT public.%s', f)), '42501', format('authenticated cannot call %s', split_part(f, '(', 1)))
FROM unnest(ARRAY[
  format('wp_claim_write(%L)', 'apply:x:r1:1'), format('wp_finish_write(%L, %L, %L)', 'apply:x:r1:1', 'applied', '{}'),
  format('seo_action_approve(%L, %L, 1, %L)', gen_random_uuid(), current_setting('test.a1'), 'clerk_wa_owner'),
  format('seo_action_begin(%L, %L, %L, 1, %L)', gen_random_uuid(), current_setting('test.a1'), 'apply', 'clerk_wa_owner'),
  format('wp_connection_save(%L, %L, %L, %L, %L, %L, 1)', current_setting('test.a1'), gen_random_uuid(), 'clerk_wa_owner', '{}', '\x00', '\x00'),
  format('wp_connection_require_reauth(%L, %L)', current_setting('test.a1'), 'WP_AUTH'),
  format('wp_limits(%L)', current_setting('test.a1'))]) AS f;
SELECT is(pg_temp.errcode('SELECT max_wp_writes_per_site_day FROM public.organization_usage_limits'), '42501',
  'members cannot read the new limit columns (column allow-list unchanged)');
RESET ROLE;
SET LOCAL ROLE anon;
SELECT is(pg_temp.errcode('SELECT count(*) FROM public.wp_connections'), '42501', 'anon cannot read connections');
SELECT is(pg_temp.errcode(format('SELECT public.wp_claim_write(%L)', 'apply:x:r1:1')), '42501', 'anon cannot claim a write');
RESET ROLE;

SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);

-- Helpers agree with the TypeScript implementation (tests/wordpress-engine.test.ts pins the same vector) -------------
SELECT is(wp_internal.approval_digest('11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222', 'page', 42, 'description',
  wp_internal.sha256_hex(''), 'New description', 3, 'user_abc'), '1f923142160120269c9a4b08063eaabcbd87e63e06cbe627ac697f7aabb93ae5',
  'the approval digest matches the TypeScript digest byte for byte');
SELECT is(wp_internal.approval_digest('11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222', 'page', 42, 'description',
  wp_internal.sha256_hex(''), 'New description', 3, NULL), NULL, 'a missing part gives no digest');
SELECT is(wp_internal.value_problem('title', v), p, format('value rule: %s', coalesce(p, 'accepted')))
FROM (VALUES ('  ', 'EMPTY'), (repeat('a', 301), 'TOO_LONG'), (E'a\u0007b', 'CONTROL_CHARACTERS'), ('<b>x</b>', 'HTML_NOT_ALLOWED'),
  ('%%title%% | Site', 'TEMPLATE_VARIABLE'), ('Fast websites for clinics | Studio', NULL)) AS t(v, p);

-- Transitions: defined in one place ------------------------------------------------------------------------------
SELECT ok(NOT ai_internal.action_transition_allowed('verified', 'applied', 'status', NULL, 'integration'), 'a verified change cannot be marked done by hand');
SELECT ok(NOT ai_internal.action_transition_allowed('applied', 'suggested', 'status', NULL, 'integration'), 'an applied change cannot be reopened by hand');
SELECT ok(ai_internal.action_transition_allowed('applied', 'suggested', 'status', NULL, 'manual'), 'a manual completion can be reopened');
SELECT ok(NOT ai_internal.action_transition_allowed('awaiting_approval', 'in_progress', 'apply_attempt', 'apply', NULL), 'nothing is applied without approval');
SELECT ok(NOT ai_internal.action_transition_allowed('in_progress', 'failed', 'uncertain', 'apply', NULL), 'an uncertain write is not failed');
SELECT ok(NOT ai_internal.action_transition_allowed('rolled_back', 'applied', 'applied', 'apply', NULL), 'a rolled-back task needs a new proposal');

-- Connection: owner or admin; the secret is stored encrypted, never readable by members ---------------------------
SELECT throws_ok(format('SELECT public.wp_connection_save(%L, %L, %L, %L, %L, %L, 1)', pg_temp.s('a1'), pg_temp.s('conn'), 'clerk_wa_editor',
  '{"site_url":"https://wa.example/"}', '\x01', '\x02'), 'WA001', NULL, 'an editor cannot connect WordPress');
SELECT throws_ok(format('SELECT public.wp_connection_save(%L, %L, %L, %L, %L, %L, 1)', pg_temp.s('a1'), pg_temp.s('conn'), 'clerk_wa_b',
  '{"site_url":"https://wa.example/"}', '\x01', '\x02'), 'WA001', NULL, 'an owner of another organization cannot connect this project');
SELECT lives_ok(format('SELECT public.wp_connection_save(%L, %L, %L, %L, %L, %L, 1)', pg_temp.s('a1'), pg_temp.s('conn'), 'clerk_wa_owner',
  '{"site_url":"https://wa.example/","username":"asimply","seo_plugin":"yoast","seo_plugin_version":"25.3","seo_plugin_supported":true}',
  '\x00112233445566778899aabbccddeeff0011223344', '\x000102030405060708090a0b'), 'an owner connects WordPress');
SELECT throws_ok(format('SELECT public.wp_connection_save(%L, %L, %L, %L, %L, %L, 1)', pg_temp.s('a1'), gen_random_uuid(), 'clerk_wa_owner',
  '{"site_url":"https://wa.example/","username":"asimply"}', '\x00112233445566778899aabbccddeeff0011223344', '\x000102030405060708090a0b'), 'WA006', NULL, 'a second connection id for the same project is refused');
SELECT is((SELECT status FROM public.wp_connections WHERE project_id = pg_temp.s('a1')), 'active', 'the connection is active');
SELECT is(pg_temp.errcode(format('INSERT INTO public.wp_connections (id, project_id, organization_id, status, site_url, connected_by) VALUES (%L, %L, %L, %L, %L, %L)',
  pg_temp.s('conn_b'), pg_temp.s('b1'), pg_temp.s('org_b'), 'reauth_required', 'https://wb.example/x', 'clerk_wa_b')), '23514', 'a site address with a path is refused');

-- Tasks: an executable task needs a page; one open task per page and field -----------------------------------------
SELECT throws_ok(format('SELECT public.seo_task_create(%L, %L, %L)', pg_temp.s('a1'),
  '{"source":"manual","title":"t","action":"a","priority":"low","action_type":"set_seo_title"}', 'clerk_wa_owner'), '22023', NULL,
  'an executable task without a page is refused');
SELECT set_config('test.t1', pg_temp.task(pg_temp.s('a1'), 'about')::text, true);
SELECT is(pg_temp.task(pg_temp.s('a1'), 'about'), pg_temp.s('t1'), 'a second open task for the same page and field returns the first');
SELECT is((pg_temp.ex(pg_temp.s('t1'))).field, 'description', 'the execution targets the meta description');
SELECT is((pg_temp.ex(pg_temp.s('t1'))).revision, 0, 'no revision before a proposal');

-- Proposal: owner, admin or editor; the value rules are enforced here too ------------------------------------------
SELECT throws_ok(format('SELECT public.seo_action_propose(%L, %L, %L, %L)', pg_temp.s('t1'), pg_temp.s('a1'), 'clerk_wa_viewer',
  pg_temp.proposal(pg_temp.s('conn'), 'Old', 'New')), 'WA001', NULL, 'a viewer cannot propose');
SELECT throws_ok(format('SELECT public.seo_action_propose(%L, %L, %L, %L)', pg_temp.s('t1'), pg_temp.s('a1'), 'clerk_wa_editor',
  pg_temp.proposal(pg_temp.s('conn'), 'Old', '<script>x</script>')), 'WA010', NULL, 'HTML is refused');
SELECT throws_ok(format('SELECT public.seo_action_propose(%L, %L, %L, %L)', pg_temp.s('t1'), pg_temp.s('a1'), 'clerk_wa_editor',
  pg_temp.proposal(pg_temp.s('conn'), 'Old', 'Old')), 'WA010', NULL, 'an unchanged value is refused');
SELECT throws_ok(format('SELECT public.seo_action_propose(%L, %L, %L, %L)', pg_temp.s('t1'), pg_temp.s('a1'), 'clerk_wa_editor',
  pg_temp.proposal(pg_temp.s('conn'), 'Old', 'New') || '{"before_hash":"0000000000000000000000000000000000000000000000000000000000000000"}'),
  '22023', NULL, 'a before hash that is not the hash of the before value is refused');
SELECT throws_ok(format('SELECT public.seo_action_propose(%L, %L, %L, %L)', pg_temp.s('t1'), pg_temp.s('a1'), 'clerk_wa_editor',
  pg_temp.proposal(gen_random_uuid(), 'Old', 'New')), 'WA006', NULL, 'a proposal read through another connection is refused');
SELECT is(public.seo_action_propose(pg_temp.s('t1'), pg_temp.s('a1'), 'clerk_wa_editor', pg_temp.proposal(pg_temp.s('conn'), 'Old', 'First value')) ->> 'revision',
  '1', 'an editor proposes revision 1');
SELECT is(pg_temp.status(pg_temp.s('t1')), 'awaiting_approval', 'the task awaits approval');

-- Approval: owner or admin, exactly one revision --------------------------------------------------------------------
SELECT throws_ok(format('SELECT public.seo_action_approve(%L, %L, 1, %L)', pg_temp.s('t1'), pg_temp.s('a1'), 'clerk_wa_editor'),
  'WA001', NULL, 'an editor cannot approve');
SELECT throws_ok(format('SELECT public.seo_action_approve(%L, %L, 2, %L)', pg_temp.s('t1'), pg_temp.s('a1'), 'clerk_wa_owner'),
  'WA002', NULL, 'approving a revision that is not the current one is refused');
SELECT throws_ok(format('SELECT public.seo_action_approve(%L, %L, 1, %L)', pg_temp.s('t1'), pg_temp.s('b1'), 'clerk_wa_b'),
  'P0002', NULL, 'another organization cannot reach the task through its own project');
SELECT lives_ok(format('SELECT public.seo_action_approve(%L, %L, 1, %L)', pg_temp.s('t1'), pg_temp.s('a1'), 'clerk_wa_admin'), 'an admin approves revision 1');
SELECT is((pg_temp.ex(pg_temp.s('t1'))).approval_digest, wp_internal.approval_digest(pg_temp.s('a1'), pg_temp.s('conn'), 'page', 42, 'description',
  wp_internal.sha256_hex('Old'), 'First value', 1, 'clerk_wa_admin'), 'the stored approval digest binds project, connection, object, values, revision and approver');

-- A material change invalidates the approval ----------------------------------------------------------------------
SELECT is(public.seo_action_propose(pg_temp.s('t1'), pg_temp.s('a1'), 'clerk_wa_editor', pg_temp.proposal(pg_temp.s('conn'), 'Old', 'Second value')) ->> 'revision',
  '2', 'a new proposal is revision 2');
SELECT is((pg_temp.ex(pg_temp.s('t1'))).approval_digest, NULL, 'the new proposal clears the approval');
SELECT is(pg_temp.status(pg_temp.s('t1')), 'awaiting_approval', 'the task awaits approval again');
SELECT throws_ok(format('SELECT public.seo_action_begin(%L, %L, %L, 2, %L)', pg_temp.s('t1'), pg_temp.s('a1'), 'apply', 'clerk_wa_owner'),
  'TS001', NULL, 'an unapproved revision cannot be applied');
SELECT lives_ok(format('SELECT public.seo_action_approve(%L, %L, 2, %L)', pg_temp.s('t1'), pg_temp.s('a1'), 'clerk_wa_owner'), 'the owner approves revision 2');

-- Apply: owner or admin, approved revision, one write in flight -----------------------------------------------------
SELECT throws_ok(format('SELECT public.seo_action_begin(%L, %L, %L, 2, %L)', pg_temp.s('t1'), pg_temp.s('a1'), 'apply', 'clerk_wa_editor'),
  'WA001', NULL, 'an editor cannot apply');
SELECT throws_ok(format('SELECT public.seo_action_begin(%L, %L, %L, 1, %L)', pg_temp.s('t1'), pg_temp.s('a1'), 'apply', 'clerk_wa_owner'),
  'WA002', NULL, 'applying with a stale revision is refused');
SELECT is(public.seo_action_begin(pg_temp.s('t1'), pg_temp.s('a1'), 'apply', 2, 'clerk_wa_admin') ->> 'operation_key',
  format('apply:%s:r2:1', pg_temp.s('t1')), 'apply creates the durable operation key for revision 2');
SELECT throws_ok(format('SELECT public.seo_action_begin(%L, %L, %L, 2, %L)', pg_temp.s('t1'), pg_temp.s('a1'), 'apply', 'clerk_wa_owner'),
  'TS001', NULL, 'a second apply while one is in flight is refused (no duplicate execution)');
SELECT throws_ok(format('SELECT public.seo_task_transition(%L, %L, %L, %L)', pg_temp.s('t1'), pg_temp.s('a1'), 'rejected', 'clerk_wa_owner'),
  'TS001', NULL, 'a task cannot be rejected while its write is in flight');

-- Claim: re-checks the approval before every attempt ----------------------------------------------------------------
SELECT set_config('test.op1', format('apply:%s:r2:1', pg_temp.s('t1')), true);
SELECT is(public.wp_claim_write(current_setting('test.op1')) ->> 'status', 'ready', 'the worker may send the approved value');
SELECT is(public.wp_claim_write(current_setting('test.op1')) ->> 'new_value', 'Second value', 'the claim carries the approved value');
UPDATE public.organization_members SET role = 'viewer' WHERE organization_id = pg_temp.s('org_a') AND user_id = 'clerk_wa_owner';
SELECT is(public.wp_claim_write(current_setting('test.op1')) ->> 'code', 'WP_APPROVAL_INVALID', 'an approver who lost the role invalidates the approval');
UPDATE public.organization_members SET role = 'owner' WHERE organization_id = pg_temp.s('org_a') AND user_id = 'clerk_wa_owner';
SELECT is(pg_temp.errcode(format('UPDATE public.seo_task_executions SET proposed_value = %L WHERE task_id = %L', 'Tampered', pg_temp.s('t1'))), 'none',
  'service role can change the row (simulating tampering)');
SELECT is(public.wp_claim_write(current_setting('test.op1')) ->> 'code', 'WP_APPROVAL_INVALID', 'a changed value no longer matches the approval');
UPDATE public.seo_task_executions SET proposed_value = 'Second value' WHERE task_id = pg_temp.s('t1');

-- Finish: uncertain stays uncertain; applied once ------------------------------------------------------------------
SELECT is(public.wp_finish_write(current_setting('test.op1'), 'uncertain', '{"code":"WP_TIMEOUT"}') ->> 'status', 'uncertain', 'an unanswered write is uncertain');
SELECT is(public.wp_finish_write(current_setting('test.op1'), 'failed', '{"code":"WP_UNCERTAIN"}') ->> 'status', 'uncertain',
  'giving up on an uncertain write does not mark it failed');
SELECT is(pg_temp.status(pg_temp.s('t1')), 'in_progress', 'the task stays in progress until reconciled');
SELECT is(public.wp_finish_write(current_setting('test.op1'), 'applied', '{"reconciled":true}') ->> 'state', 'applied', 'reconciliation records the write as applied');
SELECT is(pg_temp.status(pg_temp.s('t1')), 'applied', 'the task is applied, not verified');
SELECT is((SELECT completion_source FROM public.seo_tasks WHERE id = pg_temp.s('t1')), 'integration', 'applied by the integration');
SELECT is((pg_temp.ex(pg_temp.s('t1'))).applied_hash, wp_internal.sha256_hex('Second value'), 'the applied hash is the hash of the approved value');
SELECT is(public.wp_finish_write(current_setting('test.op1'), 'conflict', '{}') ->> 'status', 'finished', 'a finished write cannot be finished again');

-- Verification: only a check of the public page verifies ------------------------------------------------------------
SELECT throws_ok(format('SELECT public.seo_action_verify_result(%L, %L, %L, %L, NULL, %L)', pg_temp.s('t1'), pg_temp.s('a1'), 'matched', '{}', 'clerk_wa_viewer'),
  'WA001', NULL, 'a viewer cannot record a check');
SELECT is(public.seo_action_verify_result(pg_temp.s('t1'), pg_temp.s('a1'), 'mismatch', '{"observed_value":"Old"}', now() + interval '5 minutes', 'asimply') ->> 'status',
  'applied', 'a page still showing the old value leaves the task applied');
SELECT is((pg_temp.ex(pg_temp.s('t1'))).verify_attempts, 1, 'the check is counted');
SELECT is(public.seo_action_verify_result(pg_temp.s('t1'), pg_temp.s('a1'), 'matched', '{"observed_value":"Second value"}', NULL, 'asimply') ->> 'status',
  'verified', 'a page showing the new value verifies the task');
SELECT throws_ok(format('SELECT public.seo_task_transition(%L, %L, %L, %L)', pg_temp.s('t1'), pg_temp.s('a1'), 'applied', 'clerk_wa_owner'),
  'TS001', NULL, 'a verified change cannot be moved by hand');

-- Rollback: owner or admin; a refused rollback keeps the change; then a rollback restores the previous value ---------
SELECT throws_ok(format('SELECT public.seo_action_begin(%L, %L, %L, NULL, %L)', pg_temp.s('t1'), pg_temp.s('a1'), 'rollback', 'clerk_wa_editor'),
  'WA001', NULL, 'an editor cannot roll back');
SELECT set_config('test.rb1', public.seo_action_begin(pg_temp.s('t1'), pg_temp.s('a1'), 'rollback', NULL, 'clerk_wa_owner') ->> 'operation_key', true);
SELECT is(public.wp_claim_write(current_setting('test.rb1')) ->> 'new_value', 'Old', 'a rollback writes the previous value');
SELECT is(public.wp_claim_write(current_setting('test.rb1')) ->> 'expected_hash', wp_internal.sha256_hex('Second value'),
  'a rollback writes only over the value Asimply applied');
SELECT is(public.wp_finish_write(current_setting('test.rb1'), 'conflict', '{"code":"WP_CONFLICT"}') ->> 'state', 'conflict', 'the field was edited on the site');
SELECT is(pg_temp.status(pg_temp.s('t1')), 'verified', 'a refused rollback leaves the verified change in place');
SELECT is((pg_temp.ex(pg_temp.s('t1'))).failure_code, 'WP_ROLLBACK_REFUSED', 'the refusal is recorded');
SELECT set_config('test.rb2', public.seo_action_begin(pg_temp.s('t1'), pg_temp.s('a1'), 'rollback', NULL, 'clerk_wa_admin') ->> 'operation_key', true);
SELECT is(current_setting('test.rb2'), format('rollback:%s:r2:2', pg_temp.s('t1')), 'each rollback attempt has its own key');
SELECT is(public.wp_finish_write(current_setting('test.rb2'), 'applied', '{}') ->> 'state', 'applied', 'the rollback is applied');
SELECT is(pg_temp.status(pg_temp.s('t1')), 'rolled_back', 'the task is rolled back');
SELECT is(public.seo_action_rollback_check(pg_temp.s('t1'), pg_temp.s('a1'), '{"outcome":"observed","matched":true}') ->> 'status', 'recorded',
  'the public page after the rollback is recorded');
SELECT throws_ok(format('SELECT public.seo_action_begin(%L, %L, %L, NULL, %L)', pg_temp.s('t1'), pg_temp.s('a1'), 'rollback', 'clerk_wa_owner'),
  'TS001', NULL, 'a rolled-back task cannot be rolled back again');

-- History: every step, append-only ---------------------------------------------------------------------------------
SELECT ok((SELECT count(*) FROM public.seo_task_events WHERE task_id = pg_temp.s('t1')) >= 14, 'every step is in the history');
SELECT is((SELECT count(*)::integer FROM public.seo_task_events WHERE task_id = pg_temp.s('t1') AND event = 'uncertain'), 1, 'the uncertain outcome is in the history');
SELECT is((SELECT details ->> 'approved_role' FROM public.seo_task_events WHERE task_id = pg_temp.s('t1') AND event = 'approved' AND details ->> 'revision' = '2'),
  'owner', 'the approver role is recorded');
SELECT ok(pg_temp.errcode(format('UPDATE public.seo_task_events SET actor = %L WHERE task_id = %L', 'x', pg_temp.s('t1'))) IN ('42501', 'TE001'), 'events cannot be changed');
SELECT ok(pg_temp.errcode(format('DELETE FROM public.seo_task_events WHERE task_id = %L', pg_temp.s('t1'))) IN ('42501', 'TE001'), 'events cannot be deleted');
SELECT is(pg_temp.errcode(format('DELETE FROM public.wp_write_operations WHERE task_id = %L', pg_temp.s('t1'))), '42501', 'the write ledger cannot be deleted');

-- Daily limits per site ---------------------------------------------------------------------------------------------
INSERT INTO public.organization_usage_limits (organization_id, max_wp_writes_per_site_day, max_wp_rollbacks_per_site_day)
VALUES (pg_temp.s('org_a'), 1, 2);
SELECT set_config('test.t2', pg_temp.task(pg_temp.s('a1'), 'services')::text, true);
SELECT lives_ok(format('SELECT public.seo_action_propose(%L, %L, %L, %L)', pg_temp.s('t2'), pg_temp.s('a1'), 'clerk_wa_owner',
  pg_temp.proposal(pg_temp.s('conn'), '', 'Services description', 43)), 'a second task is proposed');
SELECT lives_ok(format('SELECT public.seo_action_approve(%L, %L, 1, %L)', pg_temp.s('t2'), pg_temp.s('a1'), 'clerk_wa_owner'), 'and approved');
SELECT throws_ok(format('SELECT public.seo_action_begin(%L, %L, %L, 1, %L)', pg_temp.s('t2'), pg_temp.s('a1'), 'apply', 'clerk_wa_owner'),
  'WA004', NULL, 'the daily write limit for the site is enforced');
SELECT is(public.wp_limits(pg_temp.s('a1')) ->> 'writes_used', '1', 'one write used today');
UPDATE public.organization_usage_limits SET max_wp_writes_per_site_day = 5 WHERE organization_id = pg_temp.s('org_a');
SELECT set_config('test.op2', public.seo_action_begin(pg_temp.s('t2'), pg_temp.s('a1'), 'apply', 1, 'clerk_wa_owner') ->> 'operation_key', true);
SELECT is(public.wp_finish_write(current_setting('test.op2'), 'applied', '{}') ->> 'state', 'applied', 'the second change is applied');
SELECT throws_ok(format('SELECT public.seo_action_begin(%L, %L, %L, NULL, %L)', pg_temp.s('t2'), pg_temp.s('a1'), 'rollback', 'clerk_wa_owner'),
  'WA005', NULL, 'the daily rollback limit for the site is enforced');

-- A conflict needs a new proposal; a failed apply may be retried ----------------------------------------------------
SELECT set_config('test.t3', pg_temp.task(pg_temp.s('a1'), 'contact', 'set_seo_title')::text, true);
SELECT lives_ok(format('SELECT public.seo_action_propose(%L, %L, %L, %L)', pg_temp.s('t3'), pg_temp.s('a1'), 'clerk_wa_owner',
  pg_temp.proposal(pg_temp.s('conn'), 'Contact', 'Contact our studio', 44)), 'a title task is proposed');
SELECT lives_ok(format('SELECT public.seo_action_approve(%L, %L, 1, %L)', pg_temp.s('t3'), pg_temp.s('a1'), 'clerk_wa_owner'), 'and approved');
SELECT set_config('test.op3', public.seo_action_begin(pg_temp.s('t3'), pg_temp.s('a1'), 'apply', 1, 'clerk_wa_owner') ->> 'operation_key', true);
SELECT is(public.wp_finish_write(current_setting('test.op3'), 'failed', '{"code":"WP_UNREACHABLE"}') ->> 'state', 'failed', 'an unreachable site fails the write');
SELECT is(public.seo_action_begin(pg_temp.s('t3'), pg_temp.s('a1'), 'apply', 1, 'clerk_wa_owner') ->> 'operation_key',
  format('apply:%s:r1:2', pg_temp.s('t3')), 'a failed apply is retried under the same approval with a new key');
SELECT is(public.wp_finish_write(format('apply:%s:r1:2', pg_temp.s('t3')), 'conflict', '{}') ->> 'state', 'conflict', 'the title was changed on the site');
SELECT throws_ok(format('SELECT public.seo_action_begin(%L, %L, %L, 1, %L)', pg_temp.s('t3'), pg_temp.s('a1'), 'apply', 'clerk_wa_owner'),
  'TS001', NULL, 'after a conflict the same value cannot be applied again');

-- Credentials revoked in WordPress; disconnect ----------------------------------------------------------------------
SELECT set_config('test.t4', pg_temp.task(pg_temp.s('a1'), 'team')::text, true);
SELECT lives_ok(format('SELECT public.seo_action_propose(%L, %L, %L, %L)', pg_temp.s('t4'), pg_temp.s('a1'), 'clerk_wa_owner',
  pg_temp.proposal(pg_temp.s('conn'), '', 'Team description', 45)), 'a fourth task is proposed');
SELECT lives_ok(format('SELECT public.seo_action_approve(%L, %L, 1, %L)', pg_temp.s('t4'), pg_temp.s('a1'), 'clerk_wa_owner'), 'and approved');
SELECT set_config('test.op4', public.seo_action_begin(pg_temp.s('t4'), pg_temp.s('a1'), 'apply', 1, 'clerk_wa_owner') ->> 'operation_key', true);
SELECT lives_ok(format('SELECT public.wp_connection_require_reauth(%L, %L)', pg_temp.s('a1'), 'WP_AUTH'), 'WordPress refused the password');
SELECT is((SELECT secret_ciphertext FROM public.wp_connections WHERE project_id = pg_temp.s('a1')), NULL, 'the stored secret is deleted');
SELECT is(public.wp_claim_write(current_setting('test.op4')) ->> 'code', 'WP_AUTH', 'a queued write is refused until WordPress is reconnected');
SELECT throws_ok(format('SELECT public.wp_connection_disconnect(%L, %L)', pg_temp.s('a1'), 'clerk_wa_editor'), 'WA001', NULL, 'an editor cannot disconnect');
SELECT lives_ok(format('SELECT public.wp_connection_disconnect(%L, %L)', pg_temp.s('a1'), 'clerk_wa_owner'), 'the owner disconnects');
SELECT is((SELECT status || ':' || coalesce(username, '-') FROM public.wp_connections WHERE project_id = pg_temp.s('a1')), 'disconnected:-',
  'disconnecting deletes the username and secret');
SELECT ok((SELECT count(*) FROM public.seo_task_events WHERE project_id = pg_temp.s('a1')) > 0, 'task history is kept after disconnecting');

-- Tenant isolation: nothing of organization A is visible through organization B's project --------------------------
SELECT is((SELECT count(*)::integer FROM public.seo_task_executions WHERE project_id = pg_temp.s('b1')), 0, 'project B1 has no executions');
SELECT throws_ok(format('SELECT public.seo_action_rollback_refused(%L, %L, %L, %L)', pg_temp.s('t2'), pg_temp.s('b1'), 'clerk_wa_b', '{}'),
  'P0002', NULL, 'organization B cannot touch organization A''s task');
SELECT throws_ok(format('SELECT public.seo_action_rollback_refused(%L, %L, %L, %L)', pg_temp.s('t2'), pg_temp.s('a1'), 'clerk_wa_b', '{}'),
  'WA001', NULL, 'a member of organization B has no role in organization A');

RESET ROLE;
SELECT * FROM finish();
ROLLBACK;
