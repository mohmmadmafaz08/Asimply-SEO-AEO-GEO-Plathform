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
-- A JWT-shaped value generated here from random claims and bytes (alg "none", never signed): the file holds no
-- token-shaped literal for the secret scanner to flag, and no real or published sample token.
CREATE FUNCTION pg_temp.b64url(p_value bytea) RETURNS text LANGUAGE sql AS $$
  SELECT translate(rtrim(replace(encode(p_value, 'base64'), E'\n', ''), '='), '+/', '-_') $$;
SELECT set_config('test.jwt', pg_temp.b64url(convert_to(json_build_object('alg', 'none', 'typ', 'JWT')::text, 'UTF8'))
  || '.' || pg_temp.b64url(convert_to(json_build_object('sub', gen_random_uuid(), 'iat', 0)::text, 'UTF8'))
  || '.' || pg_temp.b64url(sha256(convert_to(gen_random_uuid()::text, 'UTF8'))), true);
SELECT ok(current_setting('test.jwt') ~ '^[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}$', 'the generated value is JWT-shaped');
SELECT is(audit_internal.mask_url('https://q.example/j/' || current_setting('test.jwt') || '/x'), 'https://q.example/j/***/x', 'JWT in the path');
SELECT is(audit_internal.mask_text('Token ' || current_setting('test.jwt')), 'Token ' || current_setting('test.jwt'),
  'a bare JWT in page text is not detected (documented limit: text masking covers URLs only)');

-- M4.6.1 final safeguards (each reproduced on ba66e7c first: the input came back unmasked).
SELECT is(audit_internal.mask_url(input), expected, label) FROM (VALUES
  ('https://q.example/u/john%40example.com/x', 'https://q.example/u/***/x', 'percent-encoded e-mail address'),
  ('https://q.example/u/JOHN%40EXAMPLE.COM', 'https://q.example/u/***', 'percent-encoded, upper case'),
  ('https://q.example/u/a%2540b.example', 'https://q.example/u/***', 'double-encoded @'),
  ('https://q.example/u/john＠example.com', 'https://q.example/u/***', 'full-width @'),
  ('https://q.example/u/john%EF%BC%A0example.com', 'https://q.example/u/***', 'percent-encoded full-width @'),
  ('https://q.example/k/AB12-CD34-EF56-GH78', 'https://q.example/k/***', 'grouped key (letters and digits in every group)'),
  ('https://q.example/k/k7Fq-9xPz-Lm2W-8vRt-Qa4N', 'https://q.example/k/***', 'grouped key, mixed case'),
  ('https://q.example/t/aBcDeFgHiJkLmNoPqRsTuVwXyZ', 'https://q.example/t/***', 'letters-only token with random case'),
  ('https://q.example/t/%zz%40x', 'https://q.example/t/***', 'malformed encoding around an encoded @ still masked'),
  ('https://q.example/t/%E0%A4%A/%/x', 'https://q.example/t/%E0%A4%A/%/x', 'truncated or bare % stays readable and does not fail'),
  ('https://q.example/menu/caf%C3%A9-menu', 'https://q.example/menu/caf%C3%A9-menu', 'ordinary encoded text stays readable'),
  ('https://q.example/blog/top-10-tips-for-2024', 'https://q.example/blog/top-10-tips-for-2024', 'a slug with numbers stays readable'),
  ('https://q.example/docs/ProductCategoryOverview', 'https://q.example/docs/ProductCategoryOverview', 'CamelCase words stay readable'),
  ('https://q.example/p/iphone-15-pro-max', 'https://q.example/p/iphone-15-pro-max', 'a product slug stays readable')
) AS cases(input, expected, label);
SELECT is(audit_internal.mask_text(input), expected, label) FROM (VALUES
  ('Link /reset?token=abc123 returned 404', 'Link /reset?token=*** returned 404', 'root-relative URL in text'),
  ('See ./account/john@example.com/settings', 'See ./account/***/settings', 'dot-relative URL in text'),
  ('Redirects to ../confirm/3f2a9c8e7d6b5a4f3e2d1c0b9a8f7e6d', 'Redirects to ../confirm/***', 'parent-relative URL in text'),
  ('Use reset?token=abc123 instead', 'Use reset?token=*** instead', 'path-relative reference with a query'),
  ('href=/a?session=xyz', 'href=/a?session=***', 'reference after an attribute name'),
  ('(/b?key=1)', '(/b?key=***', 'reference in parentheses (the closing parenthesis is part of the masked value)'),
  ('Both /x/john@q.example and https://h.example/x/john@q.example?k=v', 'Both /x/*** and https://h.example/x/***?k=***',
   'relative and absolute forms of one path in one text'),
  ('Ratio 1/2 and/or TCP/IP, 2024/12/04. Why?', 'Ratio 1/2 and/or TCP/IP, 2024/12/04. Why?', 'ordinary slashes and question marks unchanged')
) AS cases(input, expected, label);
SELECT is(audit_internal.mask_jsonb('{"note": "target /reset?token=abc", "nested": {"/p?x=1 extra": ["see /q?t=2", {"deep": "?sid=9"}]}}'),
  '{"note": "target /reset?token=***", "nested": {"/p?x=*** extra": ["see /q?t=***", {"deep": "?sid=***"}]}}'::jsonb,
  'relative URLs in nested evidence strings and keys');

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
  ('analysis_pages', 'id,run_id,project_id,organization_id,http_status,title,meta_description,headings,internal_link_count,external_link_count,word_count,fetched_at,url_hash,depth,source,fetch_status,fetch_error_code,canonical_kind,indexability,indexability_reasons,lang,h1_count,inlinks_internal,content_stats,signal_status,failure_attribution,url_display,final_url_display,canonical_url_display,redirect_chain_display,url_key_hash,canonical_hash,hreflang_hashes,own_http_status,hreflang_display,structured_data_types_display,structured_data_types_unrecognized'),
  ('analysis_run_summaries', 'run_id,project_id,organization_id,pages_fetched,pages_failed,pages_skipped,findings_total,pages_with_findings,broken_links,duplicate_groups,findings_by_severity,findings_by_category,pages_by_status_class,pages_by_indexability,created_at,limitations_total,findings_by_attribution,pages_failed_by_attribution,link_targets_eligible,link_targets_planned,link_check_requests,link_checks_by_outcome,broken_links_via_redirect,site_rule_coverage,findings_by_rule,broken_link_source_pages,redirected_links,crawl_limitations,usage,page_findings,site_findings_stored,site_findings_omitted,site_findings_detected,error_target_source_pages'),
  ('analysis_runs', 'id,project_id,organization_id,scope,page_limit,status,stage,pages_done,findings_count,requested_by,error_code,error_message,created_at,started_at,heartbeat_at,finished_at,pages_total,pages_failed,pages_skipped,partial,engine_version,robots_status,sitemap_urls_found,sitemap_truncated,rule_manifest'),
  ('analysis_url_checks', 'id,run_id,project_id,organization_id,url_hash,http_status,method,attempts,error_code,checked_at,state,outcome,requests,confirm_after,linking_pages,broken_via_redirect,url_display,final_url_display,observation_count'),
  ('business_contexts', 'id,project_id,industry,target_locations,products_services,target_audience,competitor_urls,created_at,updated_at'),
  ('competitor_changes', 'id,project_id,organization_id,competitor_id,run_id,kind,change_display,observed_from,observed_to,status,reviewed_at,created_at'),
  ('competitor_opportunities', 'id,project_id,organization_id,item_key,engine_version,position,detected,item_display,status,action_override,note,task_id,decided_at,first_detected_at,last_detected_at'),
  ('competitor_reports', 'project_id,organization_id,run_id,engine_version,result_display,generated_at'),
  ('competitor_runs', 'id,project_id,organization_id,trigger,refresh,status,sites_total,sites_read,sites_reused,sites_failed,error_code,created_at,started_at,finished_at'),
  ('competitor_settings', 'project_id,organization_id,frequency,updated_at'),
  ('competitor_snapshots', 'id,project_id,organization_id,competitor_id,run_id,domain,crawler_version,stop_reason,usable,pages_read,snapshot_display,comparison,crawled_at,created_at'),
  ('competitors', 'id,project_id,organization_id,domain,host,name,source,relevance,note,created_at,updated_at'),
  ('gsc_connections', 'id,project_id,organization_id,status,property_url,property_type,permission_level,connected_at,property_selected_at,last_sync_at,last_error_code,last_error_at,disconnected_at,updated_at'),
  ('gsc_daily_totals', 'project_id,organization_id,search_type,date,clicks,impressions,position,fetched_at'),
  ('gsc_dimension_daily', 'id,project_id,organization_id,search_type,dimension,date,key_hash,key2_hash,page_key_hash,key_display,key2_display,clicks,impressions,position,fetched_at'),
  ('gsc_fetched_days', 'project_id,organization_id,search_type,dimension_set,date,rows,truncated,fetched_at'),
  ('gsc_sync_runs', 'id,project_id,organization_id,connection_id,trigger,status,range_start,range_end,requests_made,rows_written,error_code,error_message,created_at,started_at,heartbeat_at,finished_at'),
  ('gsc_url_inspections', 'id,project_id,organization_id,page_key,property_url,page_url_display,verdict,coverage_state,indexing_state,robots_txt_state,page_fetch_state,crawled_as,last_crawl_time,google_canonical_display,user_canonical_display,canonical_match,inspected_at,last_error_code,last_error_at'),
  ('organization_members', 'organization_id,user_id,role,created_at'),
  ('organization_usage_limits', 'organization_id,max_analysis_runs_per_day,max_firecrawl_requests_per_30_days,updated_at,max_site_runs_per_day,max_pages_per_site_run'),
  ('organizations', 'id,name,company_type,plan_id,created_by,created_at'),
  ('projects', 'id,organization_id,name,domain,normalized_url,verification_status,verification_method,verified_at,last_crawl_at,pages_analysed,archived,created_at'),
  ('search_update_revisions', 'id,update_id,revision,changed,recorded_at'),
  ('search_update_sync', 'source,last_attempt_at,last_success_at,last_status,last_error_code,items_seen,inserted,revised,unchanged'),
  ('search_updates', 'id,source,external_id,kind,title,summary,posts,status,severity,status_impact,products,started_at,ended_at,start_date,end_date,source_url,docs_url,source_created_at,source_modified_at,revision,first_seen_at,last_seen_at,revised_at'),
  ('seo_content_candidates', 'id,project_id,organization_id,run_id,phrase,phrase_hash,page_count,occurrences,page_ids,business_terms,relevance,extractor_version,created_at'),
  ('seo_insight_state', 'project_id,organization_id,engine_version,classifier_version,extractor_version,generated_at,audit_run_id,search_console_included,period_start,period_end,compare_start,compare_end,recommendations_open,candidates,thresholds'),
  ('seo_keyword_intents', 'project_id,organization_id,keyword,keyword_hash,intent,signals,classifier_version,classified_at'),
  ('seo_keyword_ideas', 'id,project_id,organization_id,run_id,position,phrase,phrase_hash,cluster,kind,coverage,target_page_id,missing_terms,ideas_version,created_at'),
  ('seo_recommendations', 'id,project_id,organization_id,fingerprint,type,engine_version,status,priority,priority_basis,subject_kind,subject_query,subject_topic,subject_page_key_hash,subject_page_display,audit_page_id,title,explanation,next_action,limitations,evidence_display,sources,period_start,period_end,compare_start,compare_end,first_detected_at,last_detected_at,effort,validation,related'),
  ('seo_monitored_pages', 'id,project_id,organization_id,page_key,created_by,created_at'),
  ('seo_monitoring_settings', 'project_id,organization_id,enabled,frequency,thresholds,updated_at'),
  ('seo_monitoring_state', 'project_id,organization_id,rule_version,evaluated_at,outcome,detail,data_through,current_start,current_end,baseline_start,baseline_end,subjects_evaluated,events_opened,events_updated,events_cleared,thresholds'),
  ('seo_performance_event_history', 'id,event_id,project_id,organization_id,kind,from_status,to_status,actor_is_asimply,actor_hash,note,task_id,created_at'),
  ('seo_performance_events', 'id,project_id,organization_id,fingerprint,rule_version,scope,metric,direction,subject_key,subject_query,subject_page_display,monitored,severity,severity_basis,status,condition,persistence,current_start,current_end,baseline_start,baseline_end,previous_value,current_value,absolute_change,relative_change,days_consistent,data_as_of,evidence_display,occurrences,first_detected_at,last_detected_at,cleared_at,status_changed_at'),
  ('seo_recovery_items', 'id,project_id,organization_id,update_id,item_key,status,action_override,note,task_id,updated_at'),
  ('seo_saved_keywords', 'id,project_id,organization_id,keyword,keyword_hash,source,tags,created_by,created_at,updated_at,topic_group,target_page_key'),
  ('seo_settings', 'project_id,organization_id,thresholds,updated_at'),
  ('seo_update_assessments', 'id,project_id,organization_id,update_id,engine_version,update_revision,outcome,stage,detail,data_through,baseline_start,baseline_end,rollout_start,rollout_end,post_start,post_end,window_days,result_display,assessed_at'),
  ('site_verifications', 'id,project_id,method,status,attempts,last_error,last_checked_at,verified_at,expires_at,created_at'),
  ('verification_audit_log', 'id,project_id,organization_id,action,actor_user_id,verification_id,details,created_at');

SELECT is(
  (SELECT string_agg(c.relname || ':' || cols, ' | ' ORDER BY c.relname) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace,
     LATERAL (SELECT string_agg(a.attname, ',' ORDER BY a.attnum) AS cols FROM pg_attribute a
              WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped AND has_column_privilege('authenticated', c.oid, a.attnum, 'SELECT')) x
   WHERE n.nspname = 'public' AND c.relkind IN ('r', 'v', 'm', 'f', 'p') AND cols IS NOT NULL),
  (SELECT string_agg(relname || ':' || columns, ' | ' ORDER BY relname) FROM expected_reads),
  'authenticated reads exactly the approved columns of exactly these tables and views (no other table or view is readable)');
-- audit_internal is not exposed by PostgREST; its reference tables are read by the invoker read functions.
SELECT is(
  (SELECT string_agg(c.relname || ':' || cols, ' | ' ORDER BY c.relname) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace,
     LATERAL (SELECT string_agg(a.attname, ',' ORDER BY a.attnum) AS cols FROM pg_attribute a
              WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped AND has_column_privilege('authenticated', c.oid, a.attnum, 'SELECT')) x
   WHERE n.nspname = 'audit_internal' AND c.relkind IN ('r', 'v', 'm', 'f', 'p') AND cols IS NOT NULL),
  'rule_evidence:rule_id,kind,signals,extractor_sensitive,ok_outcomes,page_ok,status_class,signals_required | rule_levels:rule_id,level,observations_required',
  'authenticated reads only the two rule reference tables in audit_internal (rule metadata, no tenant data)');
SELECT is((SELECT count(*)::integer FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
           WHERE n.nspname = 'audit_internal' AND c.relkind IN ('r', 'p')
             AND (has_table_privilege('authenticated', c.oid, 'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
               OR has_any_column_privilege('authenticated', c.oid, 'INSERT,UPDATE,REFERENCES'))), 0,
  'authenticated writes nothing in audit_internal');
SELECT is(
  (SELECT string_agg(c.relname || ':' || privs, ' | ' ORDER BY c.relname) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace,
     LATERAL (SELECT concat_ws(',', CASE WHEN has_table_privilege('authenticated', c.oid, 'INSERT') OR has_any_column_privilege('authenticated', c.oid, 'INSERT') THEN 'insert' END,
       CASE WHEN has_table_privilege('authenticated', c.oid, 'UPDATE') OR has_any_column_privilege('authenticated', c.oid, 'UPDATE') THEN 'update' END,
       CASE WHEN has_table_privilege('authenticated', c.oid, 'DELETE') THEN 'delete' END,
       CASE WHEN has_table_privilege('authenticated', c.oid, 'TRUNCATE,REFERENCES,TRIGGER') THEN 'other' END) AS privs) x
   WHERE n.nspname = 'public' AND c.relkind IN ('r', 'v', 'm', 'f', 'p') AND privs <> ''),
  'business_contexts:insert,update | organization_members:insert | organizations:insert,update | projects:insert,update | seo_monitored_pages:insert,delete | seo_saved_keywords:insert,update,delete',
  'authenticated writes only workspace rows (organization creation, projects, business contexts, saved keywords, monitored pages; all under RLS), no analysis data');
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
               'lease_key', 'idempotency_key', 'token', 'verification_token', 'business_context', 'key', 'key2', 'subject_page',
               'refresh_token_ciphertext', 'refresh_token_nonce', 'key_version', 'granted_scope', 'code_verifier', 'state_hash',
               'page_url', 'google_canonical', 'user_canonical')
             AND (c.relname, a.attname) <> ('projects', 'normalized_url')), NULL,
  'no sensitive original is readable (projects.normalized_url is the verified site address the member entered)');

-- Functions: exactly these are executable by authenticated; nothing by anon or PUBLIC -----------------------------
SELECT is(
  (SELECT string_agg(p.oid::regprocedure::text, ', ' ORDER BY p.oid::regprocedure::text COLLATE "C") FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname IN ('public', 'app_private') AND has_function_privilege('authenticated', p.oid, 'EXECUTE')),
  'app_private.is_organization_creator(uuid), audit_compare(uuid,uuid,uuid,jsonb,text,integer,text), audit_finding(uuid,uuid,uuid), '
  || 'audit_finding_facets(uuid,uuid,jsonb), audit_finding_pages(uuid,uuid,uuid,jsonb,text,integer), audit_findings(uuid,uuid,jsonb,text,text,integer), '
  || 'audit_history(uuid,jsonb,text,integer), audit_link_referrers(uuid,uuid,bigint,text,integer), audit_link_target(uuid,uuid,bigint), audit_link_targets(uuid,uuid,jsonb,text,text,integer), '
  || 'audit_page(uuid,uuid,uuid), audit_page_inlinks(uuid,uuid,uuid,text,integer), audit_pages(uuid,uuid,jsonb,text,text,integer), audit_run_overview(uuid,uuid), competitor_change_list(uuid,uuid,text), competitor_context(uuid,date,date), competitor_overview(uuid), competitor_report(uuid), competitor_site(uuid,uuid), create_organization(text,text), '
  || 'seo_candidates(uuid,jsonb,text,text,integer), seo_changes(uuid,text,text,text,date,date,date,date,integer,text,integer), seo_event(uuid,uuid), seo_events(uuid,jsonb,text,integer), seo_keyword_ideas(uuid), seo_monitored(uuid,date,date,date,date), seo_monitoring_status(uuid), seo_page(uuid,text,text,date,date,date,date), seo_pages(uuid,text,date,date,date,date,jsonb,text,text,integer), '
  || 'seo_performance(uuid,text,date,date,date,date), seo_query(uuid,text,text,date,date,date,date), seo_recommendation(uuid,uuid), seo_recommendation_list(uuid,jsonb,text,integer), '
  || 'seo_rows(uuid,text,text,date,date,date,date,jsonb,text,text,integer), seo_saved_keywords_list(uuid,text,date,date,date,date,jsonb,text,integer), seo_search_update(uuid,uuid), seo_search_updates(uuid), seo_status(uuid)',
  'authenticated executes only the audit and SEO reads, organization creation and the RLS membership helper');
SELECT is((SELECT count(*)::integer FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           WHERE n.nspname IN ('public', 'app_private', 'audit_internal', 'seo_internal')
             AND (has_function_privilege('anon', p.oid, 'EXECUTE') OR p.proacl IS NULL OR EXISTS (
               SELECT 1 FROM aclexplode(p.proacl) acl WHERE acl.grantee = 0 AND acl.privilege_type = 'EXECUTE'))), 0,
  'no application function is executable by anon or PUBLIC');
SELECT is((SELECT count(*)::integer FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           WHERE n.nspname = 'audit_internal' AND p.proname LIKE 'mask%' AND has_function_privilege('authenticated', p.oid, 'EXECUTE')), 0,
  'browser roles cannot execute the masking functions');
SELECT is((SELECT count(*)::integer FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           WHERE n.nspname IN ('public', 'audit_internal', 'seo_internal') AND p.prosecdef AND has_function_privilege('authenticated', p.oid, 'EXECUTE')), 0,
  'no security definer function is executable by authenticated in public, audit_internal or seo_internal');
SELECT is((SELECT count(*)::integer FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'seo_internal' AND c.relkind IN ('r', 'v', 'm', 'p')), 0,
  'seo_internal holds functions only (no table a browser role could read)');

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
