-- Two sessions reserve AI generations for one project at the same time. The limit allows one more request.
-- Real concurrency needs committed data and separate sessions, so this test uses dblink and removes its fixed-ID
-- fixtures before and after (the same pattern as site_crawl_budget_concurrency_test.sql).
BEGIN;
SELECT plan(4);

CREATE EXTENSION IF NOT EXISTS dblink WITH SCHEMA extensions;
SELECT set_config('test.conn', format('host=%s port=%s dbname=postgres user=postgres password=postgres',
  host(inet_server_addr()), inet_server_port()), true);
SELECT extensions.dblink_connect('setup', current_setting('test.conn'));
SELECT extensions.dblink_connect('c1', current_setting('test.conn'));
SELECT extensions.dblink_connect('c2', current_setting('test.conn'));

SELECT extensions.dblink_exec('setup', $$
  DELETE FROM public.organizations WHERE id = '0a1a1a1a-0000-4000-8000-000000000001';
  INSERT INTO public.organizations (id, name, company_type, created_by)
  VALUES ('0a1a1a1a-0000-4000-8000-000000000001', 'AI Concurrency Org', 'SMB', 'clerk_ai_concurrency');
  INSERT INTO public.projects (id, organization_id, name, domain, normalized_url, verification_method)
  VALUES ('0a1a1a1a-0000-4000-8000-0000000000a1', '0a1a1a1a-0000-4000-8000-000000000001', 'P1', 'ai1.example',
    'https://ai1.example/', 'html_meta');
  INSERT INTO public.ai_usage_limits (organization_id, max_requests_per_project_day, max_requests_per_org_day)
  VALUES ('0a1a1a1a-0000-4000-8000-000000000001', 1, 5);
$$);

-- Session 1 reserves the last allowed request and keeps its transaction open; session 2 asks for a different input.
SELECT extensions.dblink_exec('c1', 'BEGIN');
SELECT extensions.dblink_exec('c2', 'BEGIN');
SELECT extensions.dblink_send_query('c1', $$SELECT public.ai_reserve_generation('0a1a1a1a-0000-4000-8000-0000000000a1', 'summary', '',
  sha256('one'::bytea), sha256('e'::bytea), now(), 'ai-test', 'gemini', 'test-model', 'clerk_ai_concurrency')$$);
SELECT * FROM extensions.dblink_get_result('c1') AS r(result jsonb);
SELECT * FROM extensions.dblink_get_result('c1') AS r(result jsonb);
SELECT extensions.dblink_send_query('c2', $$SELECT public.ai_reserve_generation('0a1a1a1a-0000-4000-8000-0000000000a1', 'plan', '',
  sha256('two'::bytea), sha256('e'::bytea), now(), 'ai-test', 'gemini', 'test-model', 'clerk_ai_concurrency')$$);
SELECT pg_sleep(0.5);
SELECT is(extensions.dblink_is_busy('c2'), 1, 'the second reservation waits while the first is uncommitted');
SELECT extensions.dblink_exec('c1', 'COMMIT');
SELECT * FROM extensions.dblink_get_result('c2', false) AS r(result jsonb);
SELECT matches(extensions.dblink_error_message('c2'), 'limit reached for this project', 'the second request is refused once the first commits');
SELECT * FROM extensions.dblink_get_result('c2', false) AS r(result jsonb);
SELECT extensions.dblink_exec('c2', 'ROLLBACK', false);

SELECT is(
  (SELECT n FROM extensions.dblink('setup', $$
     SELECT count(*)::integer FROM public.ai_generations WHERE organization_id = '0a1a1a1a-0000-4000-8000-000000000001' $$) AS t(n integer)),
  1, 'only one generation was reserved');
SELECT is(
  (SELECT n FROM extensions.dblink('setup', $$
     SELECT coalesce(sum(attempts), 0)::integer FROM public.ai_generations
     WHERE organization_id = '0a1a1a1a-0000-4000-8000-000000000001' $$) AS t(n integer)),
  1, 'exactly the limit was used, never more');

SELECT extensions.dblink_exec('setup', $$DELETE FROM public.organizations WHERE id = '0a1a1a1a-0000-4000-8000-000000000001'$$);
SELECT extensions.dblink_disconnect('c1');
SELECT extensions.dblink_disconnect('c2');
SELECT extensions.dblink_disconnect('setup');

SELECT * FROM finish();
ROLLBACK;
