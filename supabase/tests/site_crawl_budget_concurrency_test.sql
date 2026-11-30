-- Two sessions start site runs for different projects of one organization at the same time.
-- The budget allows one run. Real concurrency needs committed data and separate sessions,
-- so this test uses dblink and removes its fixed-ID fixtures before and after.
BEGIN;
SELECT plan(4);

CREATE EXTENSION IF NOT EXISTS dblink WITH SCHEMA extensions;
-- dblink requires password authentication; loopback is "trust" in the local stack, so connect
-- to the address this session arrived on (password auth). Local-stack default credentials.
SELECT set_config('test.conn', format('host=%s port=%s dbname=postgres user=postgres password=postgres',
  host(inet_server_addr()), inet_server_port()), true);
SELECT extensions.dblink_connect('setup', current_setting('test.conn'));
SELECT extensions.dblink_connect('c1', current_setting('test.conn'));
SELECT extensions.dblink_connect('c2', current_setting('test.conn'));

SELECT extensions.dblink_exec('setup', $$
  DELETE FROM public.organizations WHERE id = '0c0c0c0c-0000-4000-8000-000000000001';
  INSERT INTO public.organizations (id, name, company_type, created_by)
  VALUES ('0c0c0c0c-0000-4000-8000-000000000001', 'Concurrency Org', 'SMB', 'clerk_concurrency');
  INSERT INTO public.organization_members (organization_id, user_id, role)
  VALUES ('0c0c0c0c-0000-4000-8000-000000000001', 'clerk_concurrency', 'owner')
  ON CONFLICT DO NOTHING;
  INSERT INTO public.projects (id, organization_id, name, domain, normalized_url, verification_method,
    verification_status, verified_at)
  VALUES
    ('0c0c0c0c-0000-4000-8000-0000000000a1', '0c0c0c0c-0000-4000-8000-000000000001', 'P1', 'p1.example',
     'https://p1.example/', 'html_meta', 'verified', now()),
    ('0c0c0c0c-0000-4000-8000-0000000000a2', '0c0c0c0c-0000-4000-8000-000000000001', 'P2', 'p2.example',
     'https://p2.example/', 'html_meta', 'verified', now());
  INSERT INTO public.business_contexts (project_id, industry, target_locations, products_services, target_audience, competitor_urls)
  VALUES
    ('0c0c0c0c-0000-4000-8000-0000000000a1', 'Software', ARRAY['India'], ARRAY['Apps'], 'Founders', ARRAY[]::text[]),
    ('0c0c0c0c-0000-4000-8000-0000000000a2', 'Software', ARRAY['India'], ARRAY['Apps'], 'Founders', ARRAY[]::text[]);
  INSERT INTO public.organization_usage_limits (organization_id, max_firecrawl_requests_per_30_days)
  VALUES ('0c0c0c0c-0000-4000-8000-000000000001', 10);
$$);

-- Session 1 reserves the whole budget and keeps its transaction open; session 2 starts meanwhile.
SELECT extensions.dblink_exec('c1', 'BEGIN');
SELECT extensions.dblink_exec('c2', 'BEGIN');
SELECT extensions.dblink_send_query('c1',
  $$SELECT public.create_analysis_run('0c0c0c0c-0000-4000-8000-0000000000a1', 'clerk_concurrency', 'site')$$);
SELECT * FROM extensions.dblink_get_result('c1') AS r(result jsonb);
SELECT * FROM extensions.dblink_get_result('c1') AS r(result jsonb);
SELECT extensions.dblink_send_query('c2',
  $$SELECT public.create_analysis_run('0c0c0c0c-0000-4000-8000-0000000000a2', 'clerk_concurrency', 'site')$$);
SELECT pg_sleep(0.5);
SELECT is(extensions.dblink_is_busy('c2'), 1, 'the second reservation waits while the first is uncommitted');
SELECT extensions.dblink_exec('c1', 'COMMIT');
SELECT * FROM extensions.dblink_get_result('c2', false) AS r(result jsonb);
SELECT matches(extensions.dblink_error_message('c2'), 'fetch limit', 'the second run is refused once the first commits');
SELECT * FROM extensions.dblink_get_result('c2', false) AS r(result jsonb);
SELECT extensions.dblink_exec('c2', 'ROLLBACK', false);

SELECT is(
  (SELECT reserved FROM extensions.dblink('setup', $$
     SELECT coalesce(sum(r.reserved), 0)::integer FROM public.crawl_budget_reservations r
     WHERE r.organization_id = '0c0c0c0c-0000-4000-8000-000000000001' AND r.status = 'active' $$) AS t(reserved integer)),
  10, 'exactly the budget is reserved, never more');
SELECT is(
  (SELECT runs FROM extensions.dblink('setup', $$
     SELECT count(*)::integer FROM public.analysis_runs
     WHERE organization_id = '0c0c0c0c-0000-4000-8000-000000000001' $$) AS t(runs integer)),
  1, 'only one run was created');

SELECT extensions.dblink_exec('setup', $$DELETE FROM public.organizations WHERE id = '0c0c0c0c-0000-4000-8000-000000000001'$$);
SELECT extensions.dblink_disconnect('c1');
SELECT extensions.dblink_disconnect('c2');
SELECT extensions.dblink_disconnect('setup');

SELECT * FROM finish();
ROLLBACK;
