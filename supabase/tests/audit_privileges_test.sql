BEGIN;

SELECT * FROM no_plan();

-- M4.6.1: read boundaries. The exact privilege inventory of browser roles (any new exposure fails here), masking,
-- default privileges for objects created later, role switching and statistics. HTTP-level probes against the local
-- PostgREST are in tests/security/audit-boundary.test.ts (npm run test:security).

-- Masking (display columns; run as the owner: browser roles cannot execute the masking functions) ----------------
SELECT is(audit_internal.mask_url(input), expected, label) FROM (VALUES
  ('https://user:pw@q.example/a?token=abc&page=2&lang=en&id=123#access_token=xyz', 'https://q.example/a?token=***&page=***&lang=***&id=***',
   'credentials and fragment removed; every query value masked, numeric and "harmless" names included'),
  ('https://q.example/a?%74oken=1&token=2&TOKEN=3', 'https://q.example/a?***=***&token=***&TOKEN=***', 'encoded names masked; repeated and mixed-case parameters each masked'),
  ('https://q.example/p?next=https://evil.example/?sig=1', 'https://q.example/p?next=***', 'a nested URL in a value is masked as a whole'),
  ('https://q.example/a?flag&=x&a b=1&x=', 'https://q.example/a?***&***=***&***=***&x=***', 'valueless, unnamed and malformed parameters masked'),
  ('https://q.example/invite/3f2a9c8e7d6b5a4f3e2d1c0b9a8f7e6d/accept', 'https://q.example/invite/***/accept', 'hex token in the path'),
  ('https://q.example/u/john.doe@example.com/x', 'https://q.example/u/***/x', 'e-mail address in the path'),
  -- A synthetic JWT shape, assembled from parts so the file holds no token-shaped literal (the secret scanner).
  ('https://q.example/j/' || 'eyJhbGciOiJub25lIn0' || '.' || 'eyJzdWIiOiJ0ZXN0In0' || '.' || 'c3ludGhldGljX3NpZw', 'https://q.example/j/***', 'JWT in the path'),
  ('https://q.example/o/550e8400-e29b-41d4-a716-446655440000', 'https://q.example/o/***', 'UUID in the path'),
  ('https://q.example/r/Ab12Cd34Ef56Gh78Ij90Kl', 'https://q.example/r/***', 'token-like identifier in the path'),
  ('https://q.example/n/4111111111111111', 'https://q.example/n/***', 'long digit run in the path'),
  ('https://q.example/page;jsessionid=ABC123?x=1', 'https://q.example/page;***?x=***', 'matrix session parameters'),
  ('https://q.example/blog/my-long-post-title-2024-12-03', 'https://q.example/blog/my-long-post-title-2024-12-03', 'an ordinary slug stays readable'),
  ('/relative/path?q=secret#frag', '/relative/path?q=***', 'relative URLs'),
  ('//cdn.q.example/x?k=v', '//cdn.q.example/x?k=***', 'protocol-relative URLs'),
  ('not a url', 'not a url', 'plain text unchanged'),
  ('%zz?%%=1&a=%', '%zz?***=***&a=***', 'malformed percent-encoding does not fail')
) AS cases(input, expected, label);
SELECT is(length(audit_internal.mask_url('https://q.example/' || repeat('z/', 2500))), 2048, 'display URLs are capped');
SELECT is(audit_internal.mask_text('Canonical https://q.example/a?session=1 and //cdn.q.example/x?k=v. Done'),
  'Canonical https://q.example/a?session=*** and //cdn.q.example/x?k=*** Done', 'every URL in free text is masked');
SELECT is(audit_internal.mask_jsonb('{"https://q.example/?t=1": [{"url": "/p?x=1", "n": 3, "note": "see https://q.example/z?k=2"}]}'),
  '{"https://q.example/?t=***": [{"n": 3, "url": "/p?x=***", "note": "see https://q.example/z?k=***"}]}'::jsonb,
  'evidence: keys, URL strings and URLs inside strings');
SELECT is(audit_internal.mask_jsonb('[[[[[[[[[["https://q.example/a?token=x"]]]]]]]]]]') #>> '{0,0,0,0,0,0,0,0,0}', '[omitted]',
  'evidence deeper than 8 levels is omitted, never passed through');

-- Exact inventory: what authenticated can read (column allowlists) and write; anon has nothing ------------------
CREATE TEMP TABLE expected_reads (relname text, columns text);
INSERT INTO expected_reads VALUES
  ('analysis_crawl_urls', 'id,run_id,project_id,organization_id,url_hash,source,status,skip_reason,in_sitemap'),
  ('analysis_finding_pages', 'finding_id,page_id,run_id,project_id,organization_id'),
  ('analysis_findings', 'id,run_id,page_id,project_id,organization_id,rule_id,rule_version,category,severity,title,created_at,scope,subject,fingerprint,severity_rank,attribution,origin,description_display,recommendation_display,evidence_display'),
  ('analysis_page_links', 'id,run_id,project_id,organization_id,page_id,to_url_hash,is_internal,occurrences'),
  ('analysis_pages', 'id,run_id,project_id,organization_id,http_status,title,meta_description,headings,internal_link_count,external_link_count,word_count,fetched_at,url_hash,depth,source,fetch_status,fetch_error_code,canonical_kind,indexability,indexability_reasons,lang,h1_count,inlinks_internal,content_stats,signal_status,failure_attribution,url_display,final_url_display,canonical_url_display,redirect_chain_display,url_key_hash,canonical_hash,hreflang_hashes,own_http_status'),
  ('analysis_run_summaries', 'run_id,project_id,organization_id,pages_fetched,pages_failed,pages_skipped,findings_total,pages_with_findings,broken_links,duplicate_groups,findings_by_severity,findings_by_category,pages_by_status_class,pages_by_indexability,created_at,limitations_total,findings_by_attribution,pages_failed_by_attribution,link_targets_eligible,link_targets_planned,link_check_requests,link_checks_by_outcome,broken_links_via_redirect,site_rule_coverage,findings_by_rule,broken_link_source_pages,redirected_links,crawl_limitations,usage,page_findings,site_findings_stored,site_findings_omitted,site_findings_detected,error_target_source_pages'),
  ('analysis_runs', 'id,project_id,organization_id,scope,page_limit,status,stage,pages_done,findings_count,requested_by,error_code,error_message,created_at,started_at,heartbeat_at,finished_at,pages_total,pages_failed,pages_skipped,partial,engine_version,robots_status,sitemap_urls_found,sitemap_truncated,rule_manifest'),
  ('analysis_url_checks', 'id,run_id,project_id,organization_id,url_hash,http_status,method,attempts,error_code,checked_at,state,outcome,requests,confirm_after,linking_pages,broken_via_redirect,url_display,final_url_display,observation_count'),
  ('business_contexts', 'id,project_id,industry,target_locations,products_services,target_audience,competitor_urls,created_at,updated_at'),
  ('organization_members', 'organization_id,user_id,role,created_at'),
  ('organization_usage_limits', 'organization_id,max_analysis_runs_per_day,max_firecrawl_requests_per_30_days,updated_at,max_site_runs_per_day,max_pages_per_site_run'),
  ('organizations', 'id,name,company_type,plan_id,created_by,created_at'),
  ('projects', 'id,organization_id,name,domain,normalized_url,verification_status,verification_method,verified_at,last_crawl_at,pages_analysed,archived,created_at'),
  ('site_verifications', 'id,project_id,method,status,attempts,last_error,last_checked_at,verified_at,expires_at,created_at'),
  ('verification_audit_log', 'id,project_id,organization_id,action,actor_user_id,verification_id,details,created_at');

SELECT is(
  (SELECT string_agg(c.relname || ':' || cols, ' | ' ORDER BY c.relname) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace,
     LATERAL (SELECT string_agg(a.attname, ',' ORDER BY a.attnum) AS cols FROM pg_attribute a
              WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped AND has_column_privilege('authenticated', c.oid, a.attnum, 'SELECT')) x
   WHERE n.nspname = 'public' AND c.relkind IN ('r', 'v', 'm', 'f', 'p') AND cols IS NOT NULL),
  (SELECT string_agg(relname || ':' || columns, ' | ' ORDER BY relname) FROM expected_reads),
  'authenticated reads exactly the approved columns of exactly these tables and views (no other table or view is readable)');
SELECT is(
  (SELECT string_agg(c.relname || ':' || privs, ' | ' ORDER BY c.relname) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace,
     LATERAL (SELECT concat_ws(',', CASE WHEN has_table_privilege('authenticated', c.oid, 'INSERT') OR has_any_column_privilege('authenticated', c.oid, 'INSERT') THEN 'insert' END,
       CASE WHEN has_table_privilege('authenticated', c.oid, 'UPDATE') OR has_any_column_privilege('authenticated', c.oid, 'UPDATE') THEN 'update' END,
       CASE WHEN has_table_privilege('authenticated', c.oid, 'DELETE') THEN 'delete' END,
       CASE WHEN has_table_privilege('authenticated', c.oid, 'TRUNCATE,REFERENCES,TRIGGER') THEN 'other' END) AS privs) x
   WHERE n.nspname = 'public' AND c.relkind IN ('r', 'v', 'm', 'f', 'p') AND privs <> ''),
  'business_contexts:insert,update | organization_members:insert | organizations:insert,update | projects:insert,update',
  'authenticated writes only workspace rows (organization creation, projects, business contexts; all under RLS), no analysis data');
SELECT is((SELECT count(*)::integer FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
           WHERE n.nspname = 'public' AND c.relkind IN ('r', 'v', 'm', 'f', 'p')
             AND (has_table_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
               OR has_any_column_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE,REFERENCES'))), 0, 'anon has no table or column privilege at all');
-- Generic guard: no column that holds an original URL, nested observation, token or provider identifier is readable.
SELECT is((SELECT string_agg(c.relname || '.' || a.attname, ', ' ORDER BY c.relname, a.attname) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
           JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
           WHERE n.nspname = 'public' AND has_column_privilege('authenticated', c.oid, a.attnum, 'SELECT')
             AND a.attname IN ('url', 'normalized_url', 'final_url', 'canonical_url', 'redirect_chain', 'hreflang', 'social', 'head_source',
               'evidence', 'description', 'recommendation', 'observations', 'to_url', 'anchor_text', 'src', 'value', 'body', 'sitemaps',
               'lease_key', 'idempotency_key', 'token', 'verification_token', 'business_context')
             AND (c.relname, a.attname) <> ('projects', 'normalized_url')), NULL,
  'no sensitive original is readable (projects.normalized_url is the verified site address the member entered)');

-- Functions: exactly these are executable by authenticated; nothing by anon or PUBLIC -----------------------------
SELECT is(
  (SELECT string_agg(p.oid::regprocedure::text, ', ' ORDER BY p.oid::regprocedure::text COLLATE "C") FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname IN ('public', 'app_private') AND has_function_privilege('authenticated', p.oid, 'EXECUTE')),
  'app_private.is_organization_creator(uuid), audit_compare(uuid,uuid,uuid,jsonb,text,integer), audit_finding(uuid,uuid,uuid), '
  || 'audit_finding_facets(uuid,uuid,jsonb), audit_finding_pages(uuid,uuid,uuid,jsonb,text,integer), audit_findings(uuid,uuid,jsonb,text,text,integer), '
  || 'audit_history(uuid,jsonb,text,integer), audit_link_referrers(uuid,uuid,bigint,text,integer), audit_link_targets(uuid,uuid,jsonb,text,text,integer), '
  || 'audit_page(uuid,uuid,uuid), audit_pages(uuid,uuid,jsonb,text,text,integer), audit_run_overview(uuid,uuid), create_organization(text,text)',
  'authenticated executes only the audit reads, organization creation and the RLS membership helper');
SELECT is((SELECT count(*)::integer FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           WHERE n.nspname IN ('public', 'app_private', 'audit_internal')
             AND (has_function_privilege('anon', p.oid, 'EXECUTE') OR p.proacl IS NULL OR EXISTS (
               SELECT 1 FROM aclexplode(p.proacl) acl WHERE acl.grantee = 0 AND acl.privilege_type = 'EXECUTE'))), 0,
  'no application function is executable by anon or PUBLIC');
SELECT is((SELECT count(*)::integer FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           WHERE n.nspname = 'audit_internal' AND p.proname LIKE 'mask%' AND has_function_privilege('authenticated', p.oid, 'EXECUTE')), 0,
  'browser roles cannot execute the masking functions');
SELECT is((SELECT count(*)::integer FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           WHERE n.nspname IN ('public', 'audit_internal') AND p.prosecdef AND has_function_privilege('authenticated', p.oid, 'EXECUTE')), 0,
  'no security definer function is executable by authenticated in public or audit_internal');

-- Default privileges: what the migration role creates later is not exposed ---------------------------------------
CREATE TABLE public.m461_probe (id integer, secret text);
CREATE FUNCTION public.m461_probe_fn() RETURNS integer LANGUAGE sql AS $$ SELECT 1 $$;
CREATE FUNCTION audit_internal.m461_probe_fn() RETURNS integer LANGUAGE sql AS $$ SELECT 1 $$;
SELECT is(has_table_privilege('authenticated', 'public.m461_probe', 'SELECT,INSERT,UPDATE,DELETE')
  OR has_table_privilege('anon', 'public.m461_probe', 'SELECT,INSERT,UPDATE,DELETE'), false, 'a new table grants nothing to browser roles');
SELECT is(has_function_privilege('authenticated', 'public.m461_probe_fn()', 'EXECUTE')
  OR has_function_privilege('anon', 'public.m461_probe_fn()', 'EXECUTE'), false, 'a new public function is not executable by browser roles');
SELECT is(has_function_privilege('authenticated', 'audit_internal.m461_probe_fn()', 'EXECUTE'), false,
  'a new internal function is not executable through PUBLIC');

-- Roles: no switching, no elevated attributes -----------------------------------------------------------------------
SELECT is((SELECT count(*)::integer FROM pg_auth_members am JOIN pg_roles r ON r.oid = am.member WHERE r.rolname IN ('authenticated', 'anon')), 0,
  'browser roles are members of no other role');
SELECT is((SELECT bool_or(rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb) FROM pg_roles WHERE rolname IN ('authenticated', 'anon')), false,
  'browser roles have no elevated attributes');
CREATE FUNCTION pg_temp.errcode(p_sql text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE p_sql;
  RETURN 'none';
EXCEPTION WHEN others THEN
  RETURN SQLSTATE;
END $$;
GRANT EXECUTE ON FUNCTION pg_temp.errcode(text) TO authenticated;
SET LOCAL ROLE authenticated;
-- (SET ROLE cannot be tested here: the test session's user is the owner. Browsers cannot send SQL; the JWT role claim
-- is covered by the HTTP suite, and the membership check above is the authoritative one.)
SELECT is(pg_temp.errcode('SELECT public.save_site_findings(gen_random_uuid(), ''[]'', ''{}'', ''{}'')'), '42501',
  'authenticated cannot execute worker functions');
SELECT is(pg_temp.errcode('SELECT audit_internal.mask_url(''x'')'), '42501', 'nor the masking functions');
RESET ROLE;

-- Statistics: column statistics of unreadable columns are not visible ------------------------------------------------
SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
SELECT set_config('test.org', (SELECT id::text FROM public.organizations LIMIT 1), true);
RESET ROLE;
INSERT INTO public.organizations (id, name, company_type, created_by) VALUES ('00000000-0000-4000-8000-00000000f001', 'Stats', 'SMB', 'clerk_stats');
INSERT INTO public.organization_members (organization_id, user_id, role) VALUES ('00000000-0000-4000-8000-00000000f001', 'clerk_stats', 'owner');
INSERT INTO public.projects (id, organization_id, name, domain, normalized_url, verification_method)
  VALUES ('00000000-0000-4000-8000-00000000f002', '00000000-0000-4000-8000-00000000f001', 'Stats', 's.example', 'https://s.example/', 'html_meta');
INSERT INTO public.analysis_runs (id, project_id, organization_id, requested_by, scope, page_limit)
  VALUES ('00000000-0000-4000-8000-00000000f003', '00000000-0000-4000-8000-00000000f002', '00000000-0000-4000-8000-00000000f001', 'clerk_stats', 'site', 10);
INSERT INTO public.analysis_pages (run_id, project_id, organization_id, url, normalized_url, url_hash, word_count, depth, source, fetch_status, http_status)
SELECT '00000000-0000-4000-8000-00000000f003', '00000000-0000-4000-8000-00000000f002', '00000000-0000-4000-8000-00000000f001',
  'https://s.example/p' || i || '?token=statsecret' || i, 'https://s.example/p' || i, sha256(convert_to('https://s.example/p' || i, 'UTF8')), 1, 1, 'link', 'fetched', 200
FROM generate_series(1, 50) AS i;
ANALYZE public.analysis_pages;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"clerk_stats","role":"authenticated"}', true);
SELECT is((SELECT count(*)::integer FROM pg_stats WHERE schemaname = 'public' AND tablename LIKE 'analysis%'), 0,
  'no column statistics (most common values, histograms) of analysis tables are visible to members');
RESET ROLE;
SELECT ok((SELECT count(*) FROM pg_stats WHERE tablename = 'analysis_pages' AND attname = 'url') > 0,
  'the statistics exist (the owner sees them): members are kept from them by RLS and column privileges, not by their absence');

SELECT * FROM finish();
ROLLBACK;
