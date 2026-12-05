BEGIN;

SELECT * FROM no_plan();

-- M4.6: historical comparison (audit_compare). Every class, the rule-specific reassessment requirements
-- (a finding is resolved or new only with evidence about the same subject), unknown manifests, the
-- extractor gate, homepage runs, incompatible pairs, cursor binding and tenant isolation.

CREATE FUNCTION pg_temp.h(p_url text) RETURNS bytea LANGUAGE sql AS $$ SELECT sha256(convert_to(p_url, 'UTF8')) $$;
CREATE FUNCTION pg_temp.subject(p_kind text, p_url text) RETURNS text LANGUAGE sql AS $$
  SELECT p_kind || ':' || encode(sha256(convert_to(p_url, 'UTF8')), 'hex') $$;
-- Every rule at version 1 (the fixtures use version 1 unless a test says otherwise).
CREATE FUNCTION pg_temp.manifest(p_extractor text) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('engine', 'v2', 'extractor_version', p_extractor,
    'rules', (SELECT jsonb_object_agg(rule_id, 1) FROM audit_internal.rule_evidence)) $$;
CREATE FUNCTION pg_temp.run(p_project uuid, p_scope text, p_age interval, p_manifest jsonb, p_status text DEFAULT 'succeeded')
RETURNS uuid LANGUAGE sql AS $$
  INSERT INTO public.analysis_runs (project_id, organization_id, requested_by, scope, page_limit, status, stage, finished_at, created_at,
    engine_version, rule_manifest, error_code)
  SELECT p.id, p.organization_id, 'clerk_c_a', p_scope, CASE WHEN p_scope = 'site' THEN 10 ELSE 1 END, p_status,
    CASE p_status WHEN 'succeeded' THEN 'completed' ELSE 'failed' END, now(), now() - p_age,
    CASE WHEN p_scope = 'site' THEN 'v2' ELSE 'v1' END, p_manifest, CASE WHEN p_status = 'failed' THEN 'X' END
  FROM public.projects p WHERE p.id = p_project RETURNING id;
$$;
CREATE FUNCTION pg_temp.page(p_run uuid, p_path text, p_patch jsonb DEFAULT '{}') RETURNS uuid LANGUAGE sql AS $$
  INSERT INTO public.analysis_pages (run_id, project_id, organization_id, url, normalized_url, url_hash, fetch_status, http_status, title,
    word_count, depth, source, signal_status, content_stats, canonical_url, canonical_kind, hreflang, head_source)
  SELECT r.id, r.project_id, r.organization_id, 'https://c.example' || p_path, 'https://c.example' || p_path,
    pg_temp.h('https://c.example' || p_path), coalesce(p_patch ->> 'fetch_status', 'fetched'),
    CASE WHEN p_patch ? 'http_status' THEN (p_patch ->> 'http_status')::integer ELSE 200 END, 'Title', 300, 1, 'link',
    '{"rendered_head":"collected","source_head":"collected","response_headers":"collected","redirects":"collected","headings":"collected",
      "links":"collected","images":"collected","structured_data":"collected","questions":"collected","entities":"collected","content":"collected"}'::jsonb
      || coalesce(p_patch -> 'signals', '{}'),
    jsonb_build_object('extractor_version', 'html-v3', 'word_count_source', 'html', 'truncated_fields', '[]'::jsonb),
    p_patch ->> 'canonical_url', coalesce(p_patch ->> 'canonical_kind', 'self'), p_patch -> 'hreflang',
    -- Our own request's status (head_source); "own": null or absent = not checked.
    CASE WHEN jsonb_typeof(p_patch -> 'own') = 'number' THEN jsonb_build_object('status', 'collected', 'http_status', (p_patch ->> 'own')::integer)
      ELSE '{"status":"unavailable"}'::jsonb END
  FROM public.analysis_runs r WHERE r.id = p_run RETURNING id;
$$;
CREATE FUNCTION pg_temp.page_id(p_run uuid, p_path text) RETURNS uuid LANGUAGE sql AS $$
  SELECT id FROM public.analysis_pages WHERE run_id = p_run AND url = 'https://c.example' || p_path $$;
CREATE FUNCTION pg_temp.finding(p_run uuid, p_path text, p_rule text, p_subject text DEFAULT NULL, p_version integer DEFAULT 1)
RETURNS uuid LANGUAGE sql AS $$
  INSERT INTO public.analysis_findings (run_id, page_id, project_id, organization_id, scope, rule_id, rule_version, category, severity,
    title, description, recommendation, evidence, subject, attribution, origin)
  SELECT r.id, pg_temp.page_id(p_run, p_path), r.project_id, r.organization_id, CASE WHEN p_path IS NULL THEN 'site' ELSE 'page' END,
    p_rule, p_version, (SELECT CASE split_part(p_rule, '.', 1) WHEN 'international' THEN 'international' WHEN 'canonical' THEN 'canonical'
      WHEN 'indexability' THEN 'indexability' ELSE split_part(p_rule, '.', 1) END), 'medium', 'Finding ' || p_rule, 'Description',
    'Recommendation', '{}', p_subject, 'website', CASE WHEN p_path IS NULL THEN 'site_rule' ELSE 'page_rule' END
  FROM public.analysis_runs r WHERE r.id = p_run RETURNING id;
$$;
CREATE FUNCTION pg_temp.affect(p_finding uuid, p_paths text[]) RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.analysis_finding_pages (finding_id, page_id, run_id, project_id, organization_id)
  SELECT f.id, pg_temp.page_id(f.run_id, path), f.run_id, f.project_id, f.organization_id
  FROM public.analysis_findings f, unnest(p_paths) AS path WHERE f.id = p_finding;
$$;
CREATE FUNCTION pg_temp.check(p_run uuid, p_path text, p_outcome text) RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.analysis_url_checks (run_id, project_id, organization_id, url, url_hash, state, outcome, requests, observations)
  SELECT r.id, r.project_id, r.organization_id, 'https://c.example' || p_path, pg_temp.h('https://c.example' || p_path), 'done',
    p_outcome, 1, '[{}]'::jsonb
  FROM public.analysis_runs r WHERE r.id = p_run;
$$;
CREATE FUNCTION pg_temp.link(p_run uuid, p_from text, p_to text) RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.analysis_page_links (run_id, project_id, organization_id, page_id, to_url, to_url_hash, is_internal)
  SELECT p.run_id, p.project_id, p.organization_id, p.id, 'https://c.example' || p_to, pg_temp.h('https://c.example' || p_to), true
  FROM public.analysis_pages p WHERE p.id = pg_temp.page_id(p_run, p_from);
$$;
-- Every site rule evaluated, with per-rule overrides.
CREATE FUNCTION pg_temp.coverage(p_run uuid, p_overrides jsonb DEFAULT '{}') RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.analysis_run_summaries (run_id, project_id, organization_id, site_rule_coverage)
  SELECT r.id, r.project_id, r.organization_id,
    (SELECT jsonb_object_agg(rule_id, '{"status":"evaluated","evaluated":1,"findings":0,"skipped":{}}'::jsonb) FROM audit_internal.rule_evidence)
      || p_overrides
  FROM public.analysis_runs r WHERE r.id = p_run;
$$;
-- class and reason / basis of one finding (by its id in either run) in a comparison result.
CREATE FUNCTION pg_temp.of(p_result jsonb, p_finding text) RETURNS text LANGUAGE sql AS $$
  SELECT (item ->> 'class') || ':' || coalesce(item ->> 'basis', item ->> 'reason', '-')
  FROM jsonb_array_elements(p_result -> 'items') AS item
  WHERE item ->> 'base_finding_id' = p_finding OR item ->> 'finding_id' = p_finding;
$$;
CREATE FUNCTION pg_temp.errcode(p_sql text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE p_sql;
  RETURN 'none';
EXCEPTION WHEN others THEN
  RETURN SQLSTATE || ':' || split_part(SQLERRM, ':', 1);
END;
$$;
CREATE FUNCTION pg_temp.walk(p_call text, p_limit integer) RETURNS text LANGUAGE plpgsql AS $$
DECLARE
  cursor_value text;
  page jsonb;
  collected text[] := '{}';
BEGIN
  LOOP
    EXECUTE format(p_call, quote_nullable(cursor_value), p_limit) INTO page;
    collected := collected || array(SELECT item ->> 'fingerprint' FROM jsonb_array_elements(page -> 'items') WITH ORDINALITY AS x(item, n) ORDER BY n);
    cursor_value := page ->> 'next_cursor';
    EXIT WHEN cursor_value IS NULL;
  END LOOP;
  RETURN array_to_string(collected, ',');
END;
$$;
GRANT EXECUTE ON FUNCTION pg_temp.of(jsonb, text), pg_temp.errcode(text), pg_temp.walk(text, integer) TO authenticated;
-- Helpers created by the migration role are not executable by other roles unless granted (M4.6.1 default privileges).
DO $$
DECLARE fn regprocedure;
BEGIN
  FOR fn IN SELECT p.oid::regprocedure FROM pg_proc p WHERE p.pronamespace = pg_my_temp_schema() LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role, authenticated, anon', fn);
  END LOOP;
END $$;


SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"clerk_c_a","role":"authenticated"}', true);
SELECT set_config('test.org', public.create_organization('Compare Org', 'SMB')::text, true);
WITH p AS (INSERT INTO public.projects (organization_id, name, domain, normalized_url, verification_method)
  VALUES (current_setting('test.org')::uuid, 'Compare site', 'c.example', 'https://c.example/', 'html_meta') RETURNING id)
SELECT set_config('test.project', (SELECT id::text FROM p), true);
SELECT set_config('request.jwt.claims', '{"sub":"clerk_c_b","role":"authenticated"}', true);
SELECT set_config('test.org_b', public.create_organization('Compare Other Org', 'SMB')::text, true);

SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
SELECT set_config('test.a', pg_temp.run(current_setting('test.project')::uuid, 'site', '3 hours', pg_temp.manifest('html-v3'))::text, true);
SELECT set_config('test.b', pg_temp.run(current_setting('test.project')::uuid, 'site', '1 hour', pg_temp.manifest('html-v3'))::text, true);

-- Base run A -------------------------------------------------------------------------------------------
SELECT pg_temp.page(current_setting('test.a')::uuid, path, patch) FROM (VALUES
  ('/', '{}'::jsonb), ('/p', '{}'), ('/q', '{}'), ('/f', '{}'), ('/s', '{}'), ('/dead', '{"http_status":404,"own":404}'),
  ('/dead2', '{"http_status":404,"own":404}'), ('/a', '{}'), ('/b', '{}'), ('/x', '{}'), ('/y', '{}'), ('/o', '{}'),
  ('/c', '{"canonical_kind":"other","canonical_url":"https://c.example/t"}'),
  ('/c2', '{"canonical_kind":"other","canonical_url":"https://c.example/t2"}'),
  ('/c3', '{"canonical_kind":"other","canonical_url":"https://c.example/t3"}')) AS v(path, patch);
SELECT pg_temp.coverage(current_setting('test.a')::uuid);
SELECT set_config('test.persist', pg_temp.finding(current_setting('test.a')::uuid, '/', 'content.thin')::text, true);
SELECT set_config('test.changed', pg_temp.finding(current_setting('test.a')::uuid, '/', 'metadata.title.long', NULL, 1)::text, true);
SELECT set_config('test.title_p', pg_temp.finding(current_setting('test.a')::uuid, '/p', 'metadata.title.missing')::text, true);
SELECT set_config('test.title_q', pg_temp.finding(current_setting('test.a')::uuid, '/q', 'metadata.title.missing')::text, true);
SELECT set_config('test.title_f', pg_temp.finding(current_setting('test.a')::uuid, '/f', 'metadata.title.missing')::text, true);
SELECT set_config('test.title_s', pg_temp.finding(current_setting('test.a')::uuid, '/s', 'metadata.title.missing')::text, true);
SELECT set_config('test.dead', pg_temp.finding(current_setting('test.a')::uuid, '/dead', 'availability.not_found')::text, true);
SELECT set_config('test.dead2', pg_temp.finding(current_setting('test.a')::uuid, '/dead2', 'availability.not_found')::text, true);
SELECT set_config('test.gone', pg_temp.finding(current_setting('test.a')::uuid, NULL, 'links.internal.broken',
  pg_temp.subject('url', 'https://c.example/gone'))::text, true);
SELECT set_config('test.gone2', pg_temp.finding(current_setting('test.a')::uuid, NULL, 'links.internal.broken',
  pg_temp.subject('url', 'https://c.example/gone2'))::text, true);
SELECT set_config('test.gone3', pg_temp.finding(current_setting('test.a')::uuid, NULL, 'links.internal.broken',
  pg_temp.subject('url', 'https://c.example/gone3'))::text, true);
SELECT set_config('test.gone4', pg_temp.finding(current_setting('test.a')::uuid, NULL, 'links.internal.broken',
  pg_temp.subject('url', 'https://c.example/gone4'))::text, true);
SELECT set_config('test.redir', pg_temp.finding(current_setting('test.a')::uuid, NULL, 'links.internal.redirected',
  pg_temp.subject('url', 'https://c.example/r'))::text, true);
SELECT pg_temp.affect(current_setting('test.gone')::uuid, '{/,/p}');
SELECT pg_temp.affect(current_setting('test.gone2')::uuid, '{/}');
SELECT pg_temp.affect(current_setting('test.gone3')::uuid, '{/p}');
SELECT pg_temp.affect(current_setting('test.gone4')::uuid, '{/p}');
SELECT pg_temp.affect(current_setting('test.redir')::uuid, '{/p}');
SELECT set_config('test.dup', pg_temp.finding(current_setting('test.a')::uuid, NULL, 'content.duplicate', 'content:html-v3:abc')::text, true);
SELECT pg_temp.affect(current_setting('test.dup')::uuid, '{/a,/b}');
SELECT set_config('test.tdup', pg_temp.finding(current_setting('test.a')::uuid, NULL, 'metadata.title.duplicate',
  pg_temp.subject('title', 'same'))::text, true);
SELECT pg_temp.affect(current_setting('test.tdup')::uuid, '{/x,/y}');
SELECT set_config('test.canon', pg_temp.finding(current_setting('test.a')::uuid, '/c', 'canonical.points_to_non_200',
  pg_temp.subject('canonical', 'https://c.example/t'))::text, true);
SELECT set_config('test.canon2', pg_temp.finding(current_setting('test.a')::uuid, '/c2', 'canonical.points_to_non_200',
  pg_temp.subject('canonical', 'https://c.example/t2'))::text, true);
SELECT set_config('test.canon3', pg_temp.finding(current_setting('test.a')::uuid, '/c3', 'canonical.points_to_non_200',
  pg_temp.subject('canonical', 'https://c.example/t3'))::text, true);
SELECT set_config('test.orphan', pg_temp.finding(current_setting('test.a')::uuid, '/o', 'links.orphan_in_sitemap', 'orphan')::text, true);
SELECT pg_temp.page(current_setting('test.a')::uuid, path, '{"hreflang":[{"lang":"de","href":"https://c.example/de"}]}')
FROM unnest(array['/h', '/h2', '/h3', '/h4']) AS path;
SELECT set_config('test.hl', pg_temp.finding(current_setting('test.a')::uuid, '/h', 'international.hreflang_target_unavailable',
  pg_temp.subject('alternate', 'https://c.example/de'))::text, true);
SELECT set_config('test.hl2', pg_temp.finding(current_setting('test.a')::uuid, '/h2', 'international.hreflang_target_unavailable',
  pg_temp.subject('alternate', 'https://c.example/de2'))::text, true);
SELECT set_config('test.pair', pg_temp.finding(current_setting('test.a')::uuid, '/h3', 'international.hreflang_missing_return_link',
  pg_temp.subject('alternate', 'https://c.example/h4'))::text, true);
SELECT pg_temp.affect(current_setting('test.pair')::uuid, '{/h3,/h4}');
SELECT set_config('test.robots', pg_temp.finding(current_setting('test.a')::uuid, NULL, 'indexability.blocked_by_robots_but_linked',
  pg_temp.subject('url', 'https://c.example/private'))::text, true);
SELECT pg_temp.affect(current_setting('test.robots')::uuid, '{/p}');
SELECT pg_temp.page(current_setting('test.a')::uuid, '/b2');
SELECT set_config('test.near', pg_temp.finding(current_setting('test.a')::uuid, NULL, 'content.near_duplicate', 'near:html-v3:ab')::text, true);
SELECT pg_temp.affect(current_setting('test.near')::uuid, '{/a,/b2}');

-- Compared run B ---------------------------------------------------------------------------------------
SELECT pg_temp.page(current_setting('test.b')::uuid, path, patch) FROM (VALUES
  ('/', '{}'::jsonb), ('/p', '{}'), ('/f', '{"fetch_status":"failed","http_status":null}'),
  ('/s', '{"signals":{"rendered_head":"unavailable"}}'), ('/dead', '{"http_status":500,"own":500}'),
  ('/dead2', '{"http_status":null,"own":200}'), ('/a', '{}'), ('/b', '{}'), ('/x', '{}'), ('/y', '{}'), ('/z', '{}'), ('/o', '{}'),
  ('/new', '{}'), ('/c', '{"canonical_kind":"self","canonical_url":"https://c.example/c"}'),
  ('/c2', '{"canonical_kind":"other","canonical_url":"https://c.example/t2"}'),
  ('/c3', '{"canonical_kind":"other","canonical_url":"https://C.EXAMPLE:443/t3"}')) AS v(path, patch);
SELECT pg_temp.coverage(current_setting('test.b')::uuid, '{"links.orphan_in_sitemap":{"status":"not_evaluated","reason":"insufficient_crawl_coverage"},
  "links.internal.redirected":{"status":"evaluated","evaluated":3,"findings":2,"skipped":{"finding_limit":1}}}');
SELECT set_config('test.persist_b', pg_temp.finding(current_setting('test.b')::uuid, '/', 'content.thin')::text, true);
SELECT set_config('test.changed_b', pg_temp.finding(current_setting('test.b')::uuid, '/', 'metadata.title.long', NULL, 2)::text, true);
SELECT set_config('test.server_b', pg_temp.finding(current_setting('test.b')::uuid, '/dead', 'availability.server_error')::text, true);
SELECT set_config('test.desc_b', pg_temp.finding(current_setting('test.b')::uuid, '/p', 'metadata.description.missing')::text, true);
SELECT set_config('test.desc_new_b', pg_temp.finding(current_setting('test.b')::uuid, '/new', 'metadata.description.missing')::text, true);
SELECT set_config('test.tdup_b', pg_temp.finding(current_setting('test.b')::uuid, NULL, 'metadata.title.duplicate',
  pg_temp.subject('title', 'other'))::text, true);
SELECT pg_temp.affect(current_setting('test.tdup_b')::uuid, '{/x,/y,/z}');
-- /gone: temporarily unreachable and still linked; /gone2: access restricted and still linked;
-- /gone3: reachable; /gone4: not checked, but the only referring page no longer links to it.
SELECT pg_temp.check(current_setting('test.b')::uuid, '/gone', 'temporarily_unreachable');
SELECT pg_temp.check(current_setting('test.b')::uuid, '/gone2', 'access_restricted');
SELECT pg_temp.check(current_setting('test.b')::uuid, '/gone3', 'reachable');
SELECT pg_temp.link(current_setting('test.b')::uuid, '/', '/gone');
SELECT pg_temp.link(current_setting('test.b')::uuid, '/', '/gone2');
SELECT pg_temp.link(current_setting('test.b')::uuid, '/p', '/elsewhere');
-- /h no longer declares alternates; /h2 still declares the same one (not assessed); /h4's head is truncated;
-- /private is now reachable; /b2's content observation is incomplete.
SELECT pg_temp.page(current_setting('test.b')::uuid, '/h', '{"hreflang":[]}');
SELECT pg_temp.page(current_setting('test.b')::uuid, '/h2', '{"hreflang":[{"lang":"de","href":"https://c.example/de2"}]}');
SELECT pg_temp.page(current_setting('test.b')::uuid, '/h3', '{"hreflang":[{"lang":"de","href":"https://c.example/h4"}]}');
SELECT pg_temp.page(current_setting('test.b')::uuid, '/h4', '{"signals":{"rendered_head":"truncated"}}');
SELECT pg_temp.check(current_setting('test.b')::uuid, '/private', 'reachable');
SELECT pg_temp.page(current_setting('test.b')::uuid, '/b2', '{"signals":{"content":"truncated"}}');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"clerk_c_a","role":"authenticated"}', true);
SELECT set_config('test.result', public.audit_compare(current_setting('test.project')::uuid, current_setting('test.a')::uuid,
  current_setting('test.b')::uuid, '{}', NULL, 100)::text, true);
SELECT is(current_setting('test.result')::jsonb ->> 'status', 'ok', 'comparison of two succeeded site runs');

-- Matched findings
SELECT is(pg_temp.of(current_setting('test.result')::jsonb, current_setting('test.persist')), 'persistent:-', 'same fingerprint, same version');
SELECT is(pg_temp.of(current_setting('test.result')::jsonb, current_setting('test.changed')), 'rule_changed:-',
  'same fingerprint, another rule version: never new or resolved');

-- Page rules: the page must be fetched, 2xx, with the rule's signal families collected
SELECT is(pg_temp.of(current_setting('test.result')::jsonb, current_setting('test.title_p')), 'resolved:signals_collected', 'page reassessed');
SELECT is(pg_temp.of(current_setting('test.result')::jsonb, current_setting('test.title_q')), 'not_reassessed:page_not_crawled', 'page not crawled');
SELECT is(pg_temp.of(current_setting('test.result')::jsonb, current_setting('test.title_f')), 'not_reassessed:page_failed', 'page failed');
SELECT is(pg_temp.of(current_setting('test.result')::jsonb, current_setting('test.title_s')), 'not_reassessed:signal_incomplete',
  'head not collected: missing evidence is not a resolution');

-- Availability: an observed status, not a universal 2xx condition
SELECT is(pg_temp.of(current_setting('test.result')::jsonb, current_setting('test.dead')), 'superseded:different_failure',
  'a 404 that is now a 500 is superseded by a different failure, not resolved');
SELECT is(pg_temp.of(current_setting('test.result')::jsonb, current_setting('test.server_b')), 'new:different_failure',
  'the 500 is new: the base run observed a different failure of the same page');
SELECT is(pg_temp.of(current_setting('test.result')::jsonb, current_setting('test.dead2')), 'not_reassessed:status_unknown',
  'no status observed');

-- Broken links: evidence about the same destination, or every referring page reassessed without the link
SELECT is(pg_temp.of(current_setting('test.result')::jsonb, current_setting('test.gone')), 'not_reassessed:destination_not_reassessed',
  'temporarily unreachable destination, still linked: not resolved');
SELECT is(pg_temp.of(current_setting('test.result')::jsonb, current_setting('test.gone2')), 'not_reassessed:destination_not_reassessed',
  'restricted destination, still linked: not resolved');
SELECT is(pg_temp.of(current_setting('test.result')::jsonb, current_setting('test.gone3')), 'resolved:destination_available',
  'the same destination is now reachable');
SELECT is(pg_temp.of(current_setting('test.result')::jsonb, current_setting('test.gone4')), 'not_reassessed:link_coverage_incomplete',
  'every referring page reassessed without the link, but /f failed and /dead answered 500 in run B: their links are unknown '
  '(M4.6.1 final safeguards; was resolved. The resolved case is in the "final safeguards" section)');
SELECT is(pg_temp.of(current_setting('test.result')::jsonb, current_setting('test.redir')), 'not_reassessed:finding_limit',
  'the compared run left findings of this rule out at the finding limit');

-- Duplicate groups
SELECT is(pg_temp.of(current_setting('test.result')::jsonb, current_setting('test.dup')), 'resolved:group_members_reassessed',
  'both pages reassessed with complete content, no group');
SELECT is(pg_temp.of(current_setting('test.result')::jsonb, current_setting('test.tdup')), 'not_reassessed:group_changed',
  'a changed group fingerprint over the same pages is not a resolution');
SELECT is(pg_temp.of(current_setting('test.result')::jsonb, current_setting('test.tdup_b')), 'not_comparable_new:affected_pages_not_reassessed',
  'the changed group is not new either: the base run did not crawl /z');

-- Canonical targets
SELECT is(pg_temp.of(current_setting('test.result')::jsonb, current_setting('test.canon')), 'resolved:declaration_changed',
  'the page now declares itself canonical');
SELECT is(pg_temp.of(current_setting('test.result')::jsonb, current_setting('test.canon2')), 'not_reassessed:destination_not_reassessed',
  'same declaration, destination not assessed');
SELECT is(pg_temp.of(current_setting('test.result')::jsonb, current_setting('test.canon3')), 'not_reassessed:declaration_unverifiable',
  'a differently written declaration may name the same destination: not a resolution');

-- hreflang, return links, robots, near-duplicates
SELECT is(pg_temp.of(current_setting('test.result')::jsonb, current_setting('test.hl')), 'resolved:declaration_changed',
  'the page no longer declares alternates (head complete)');
SELECT is(pg_temp.of(current_setting('test.result')::jsonb, current_setting('test.hl2')), 'not_reassessed:destination_not_reassessed',
  'the same alternate is still declared and was not assessed');
SELECT is(pg_temp.of(current_setting('test.result')::jsonb, current_setting('test.pair')), 'not_reassessed:affected_pages_not_reassessed',
  'a return-link pair needs both heads complete');
SELECT is(pg_temp.of(current_setting('test.result')::jsonb, current_setting('test.robots')), 'resolved:robots_allows_destination',
  'the blocked destination was checked in the compared run');
SELECT is(pg_temp.of(current_setting('test.result')::jsonb, current_setting('test.near')), 'not_reassessed:affected_pages_not_reassessed',
  'near-duplicates need complete content observations of every member');

-- Orphans, new findings
SELECT is(pg_temp.of(current_setting('test.result')::jsonb, current_setting('test.orphan')), 'not_reassessed:orphan_coverage_insufficient',
  'orphan rule not evaluated in the compared run');
SELECT is(pg_temp.of(current_setting('test.result')::jsonb, current_setting('test.desc_b')), 'new:signals_collected',
  'new: the base run observed the same page with the head collected');
SELECT is(pg_temp.of(current_setting('test.result')::jsonb, current_setting('test.desc_new_b')), 'not_comparable_new:page_not_crawled',
  'only in the compared run, page not in the base run');

-- Counts, coverage, filters, pagination
SELECT is(current_setting('test.result')::jsonb -> 'counts' -> 'by_class',
  '{"new": 2, "not_comparable_new": 2, "persistent": 1, "rule_changed": 1, "resolved": 6, "superseded": 1, "not_reassessed": 15}'::jsonb, 'counts per class');
SELECT is((current_setting('test.result')::jsonb -> 'counts' ->> 'total')::integer,
  (current_setting('test.result')::jsonb ->> 'total')::integer, 'unfiltered total equals the count');
SELECT is(current_setting('test.result')::jsonb -> 'coverage' -> 'limitations', '[]'::jsonb, 'no limitations between compatible runs');
SELECT is(public.audit_compare(current_setting('test.project')::uuid, current_setting('test.a')::uuid, current_setting('test.b')::uuid,
  '{"class":["resolved"]}') ->> 'total', '6', 'class filter');
SELECT is(pg_temp.walk(format($$SELECT public.audit_compare(%L::uuid, %L::uuid, %L::uuid, '{}', %%s, %%s)$$,
  current_setting('test.project'), current_setting('test.a'), current_setting('test.b')), 4),
  (SELECT string_agg(item ->> 'fingerprint', ',' ORDER BY n) FROM jsonb_array_elements(current_setting('test.result')::jsonb -> 'items')
   WITH ORDINALITY AS x(item, n)), 'pages of 4 visit every comparison row once, in order');
SELECT set_config('test.cursor', public.audit_compare(current_setting('test.project')::uuid, current_setting('test.a')::uuid,
  current_setting('test.b')::uuid, '{}', NULL, 2) ->> 'next_cursor', true);

-- M4.8a: search, source, sort, page ids, evidence levels, counts under the other filters -----------------------
RESET ROLE;
-- One resolved finding is high severity; the persistent finding is now provider-attributed (an attribution change)
-- and the "not comparable new" description finding is provider-attributed in the newer run only (a limitation).
UPDATE public.analysis_findings SET severity = 'high' WHERE id = current_setting('test.title_p')::uuid;
UPDATE public.analysis_findings SET attribution = 'provider'
WHERE id IN (current_setting('test.persist_b')::uuid, current_setting('test.desc_new_b')::uuid);
CREATE FUNCTION pg_temp.cmp(p_filters jsonb, p_limit integer DEFAULT 100, p_sort text DEFAULT NULL) RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.audit_compare(current_setting('test.project')::uuid, current_setting('test.a')::uuid, current_setting('test.b')::uuid,
    p_filters, NULL, p_limit, p_sort) $$;
GRANT EXECUTE ON FUNCTION pg_temp.cmp(jsonb, integer, text) TO authenticated, anon;
SELECT set_config('test.dead_page', pg_temp.page_id(current_setting('test.a')::uuid, '/dead')::text, true);
SELECT set_config('test.dead_page_b', pg_temp.page_id(current_setting('test.b')::uuid, '/dead')::text, true);
SET LOCAL ROLE authenticated;
SELECT set_config('test.v2', pg_temp.cmp('{}')::text, true);
SELECT is(current_setting('test.v2')::jsonb -> 'counts' -> 'by_class',
  '{"new": 2, "not_comparable_new": 2, "persistent": 1, "rule_changed": 1, "resolved": 6, "superseded": 1, "not_reassessed": 15}'::jsonb,
  'the seven classes are unchanged by the M4.8a function');
SELECT is((SELECT string_agg(k, ',' ORDER BY k) FROM jsonb_object_keys(current_setting('test.v2')::jsonb -> 'items' -> 0) k),
  'attribution,base_attribution,base_evidence_level,base_finding_id,base_page_id,base_rule_version,basis,category,class,evidence_level,'
  || 'finding_id,fingerprint,other_page_id,page_id,page_url,reason,rule_id,rule_version,scope,severity,title',
  'exactly the listed item keys (masked page URL, no original URL, evidence or hash)');
SELECT is((SELECT count(*)::integer FROM jsonb_array_elements(current_setting('test.v2')::jsonb -> 'items') i
           JOIN public.analysis_pages p ON p.id = (i ->> 'base_page_id')::uuid WHERE p.run_id <> current_setting('test.a')::uuid), 0,
  'base_page_id is a page of the baseline run');
SELECT is((SELECT count(*)::integer FROM jsonb_array_elements(current_setting('test.v2')::jsonb -> 'items') i
           JOIN public.analysis_pages p ON p.id = (i ->> 'page_id')::uuid WHERE p.run_id <> current_setting('test.b')::uuid), 0,
  'page_id is a page of the current run');
SELECT is((SELECT (i ->> 'base_page_id') || '|' || coalesce(i ->> 'page_id', '-') FROM jsonb_array_elements(current_setting('test.v2')::jsonb -> 'items') i
           WHERE i ->> 'base_finding_id' = current_setting('test.dead')),
  current_setting('test.dead_page') || '|-', 'a superseded finding carries its baseline page as its own page');
SELECT is((SELECT i ->> 'other_page_id' FROM jsonb_array_elements(current_setting('test.v2')::jsonb -> 'items') i
           WHERE i ->> 'base_finding_id' = current_setting('test.dead')),
  current_setting('test.dead_page_b'), 'and the same address in the current run as other_page_id');
SELECT is((SELECT count(*)::integer FROM jsonb_array_elements(current_setting('test.v2')::jsonb -> 'items') i
           WHERE i ->> 'base_finding_id' IS NOT NULL AND i ->> 'finding_id' IS NOT NULL AND i ->> 'other_page_id' IS NOT NULL), 0,
  'a finding present in both runs has no other_page_id');
SELECT is((SELECT (i ->> 'evidence_level') || '|' || (i ? 'base_evidence_level')::text FROM jsonb_array_elements(current_setting('test.v2')::jsonb -> 'items') i
           WHERE i ->> 'finding_id' = current_setting('test.persist_b')), 'limitation|true', 'evidence levels per run (provider-attributed: limitation)');
-- Counts per class under every filter except class, and per source under every filter except source.
SELECT is(pg_temp.cmp('{"severity":["high"]}') -> 'counts' -> 'matched_by_class', '{"resolved": 1}'::jsonb, 'per-class counts follow the severity filter');
SELECT is(pg_temp.cmp('{"severity":["high"],"class":["new"]}') -> 'counts' -> 'matched_by_class', '{"resolved": 1}'::jsonb,
  'and ignore the class filter itself');
SELECT is(pg_temp.cmp('{"severity":["high"],"class":["new"]}') ->> 'total', '0', 'while the total applies every filter');
SELECT is((SELECT bool_and((pg_temp.cmp(jsonb_build_object('class', jsonb_build_array(c), 'category', '["metadata","availability"]'::jsonb)) ->> 'total')::integer
    = coalesce((pg_temp.cmp('{"category":["metadata","availability"]}') -> 'counts' -> 'matched_by_class' ->> c)::integer, 0))
  FROM unnest(array['new', 'not_comparable_new', 'persistent', 'rule_changed', 'resolved', 'superseded', 'not_reassessed']) AS c), true,
  'each per-class count equals the class-filtered total');
SELECT is(pg_temp.cmp('{}') -> 'counts' -> 'matched_by_source', '{"website": 27, "limitations": 2}'::jsonb,
  'website findings and limitations (the attribution change counts in both)');
SELECT is(pg_temp.cmp('{"source":"website"}') ->> 'total', '27', 'website source: either run attributes it to the website');
SELECT is((SELECT string_agg(i ->> 'class', ',' ORDER BY i ->> 'class') FROM jsonb_array_elements(pg_temp.cmp('{"source":"limitations"}') -> 'items') i),
  'not_comparable_new,persistent', 'limitations source: either run does not');
SELECT is(pg_temp.cmp('{"source":"limitations","class":["persistent"]}') -> 'counts' -> 'matched_by_source',
  '{"website": 1, "limitations": 1}'::jsonb, 'source counts follow the class filter and ignore the source filter');
-- Search: title, rule id or masked page URL.
SELECT is(pg_temp.cmp('{"q":"title.missing"}') ->> 'total', '4', 'search by rule id');
SELECT is(pg_temp.cmp('{"q":"c.example/dead"}') ->> 'total', '3', 'search by the finding page''s masked URL');
SELECT is(pg_temp.cmp('{"q":"100%_"}') ->> 'total', '0', 'LIKE wildcards are literal');
SELECT is(pg_temp.cmp('{"q":"FINDING CANONICAL"}') ->> 'total', '3', 'search ignores case');
-- Sort and cursors.
SELECT is((SELECT string_agg(i ->> 'severity', ',' ORDER BY n) FROM jsonb_array_elements(pg_temp.cmp('{}', 2, 'severity') -> 'items')
  WITH ORDINALITY AS x(i, n)), 'high,medium', 'severity sort puts the most severe first');
SELECT is(pg_temp.walk(format($$SELECT public.audit_compare(%L::uuid, %L::uuid, %L::uuid, '{}', %%s, %%s, 'title')$$,
  current_setting('test.project'), current_setting('test.a'), current_setting('test.b')), 3),
  (SELECT string_agg(i ->> 'fingerprint', ',' ORDER BY n) FROM jsonb_array_elements(pg_temp.cmp('{}', 100, 'title') -> 'items')
   WITH ORDINALITY AS x(i, n)), 'title-sorted pages of 3 visit every row once, in order');
SELECT is(pg_temp.walk(format($$SELECT public.audit_compare(%L::uuid, %L::uuid, %L::uuid, '{"source":"website","q":"finding"}', %%s, %%s, 'severity')$$,
  current_setting('test.project'), current_setting('test.a'), current_setting('test.b')), 4),
  (SELECT string_agg(i ->> 'fingerprint', ',' ORDER BY n) FROM jsonb_array_elements(pg_temp.cmp('{"source":"website","q":"finding"}', 100, 'severity') -> 'items')
   WITH ORDINALITY AS x(i, n)), 'filtered, severity-sorted pages visit every row once, in order');
SELECT set_config('test.cursor_v2', (pg_temp.cmp('{"q":"finding"}', 2, 'title') ->> 'next_cursor'), true);
SELECT is(pg_temp.errcode(format($$SELECT public.audit_compare(%L::uuid, %L::uuid, %L::uuid, '{"q":"finding"}', %L, 2, 'class')$$,
  current_setting('test.project'), current_setting('test.a'), current_setting('test.b'), current_setting('test.cursor_v2'))),
  '22023:INVALID_CURSOR', 'a cursor is bound to its sort');
SELECT is(pg_temp.errcode(format($$SELECT public.audit_compare(%L::uuid, %L::uuid, %L::uuid, '{"q":"other"}', %L, 2, 'title')$$,
  current_setting('test.project'), current_setting('test.a'), current_setting('test.b'), current_setting('test.cursor_v2'))),
  '22023:INVALID_CURSOR', 'and to its search');
SELECT is(pg_temp.errcode($$SELECT pg_temp.cmp('{}', 10, 'newest')$$), '22023:INVALID_SORT', 'unknown sort');
SELECT is(pg_temp.errcode($$SELECT pg_temp.cmp('{"source":"all"}')$$), '22023:INVALID_FILTER', 'unknown source');
SELECT is(pg_temp.errcode(format($$SELECT pg_temp.cmp(%L)$$, jsonb_build_object('q', repeat('x', 201)))), '22023:INVALID_FILTER',
  'search longer than 200 characters');
SELECT is(pg_temp.errcode($$SELECT pg_temp.cmp('{"page_id":"x"}')$$), '22023:INVALID_FILTER', 'unknown filter key');
-- One compared finding by fingerprint (a shared detail link), with the same classification as in the full list.
SELECT set_config('test.fp_dead', (SELECT i ->> 'fingerprint' FROM jsonb_array_elements(current_setting('test.v2')::jsonb -> 'items') i
  WHERE i ->> 'base_finding_id' = current_setting('test.dead')), true);
SELECT set_config('test.one', pg_temp.cmp(jsonb_build_object('fingerprint', jsonb_build_array(current_setting('test.fp_dead'))))::text, true);
SELECT is(jsonb_build_array(current_setting('test.one')::jsonb ->> 'total', current_setting('test.one')::jsonb -> 'items' -> 0),
  jsonb_build_array('1', (SELECT i FROM jsonb_array_elements(current_setting('test.v2')::jsonb -> 'items') i
    WHERE i ->> 'fingerprint' = current_setting('test.fp_dead'))), 'the fingerprint filter returns that item exactly as listed');
SELECT is(pg_temp.errcode($$SELECT pg_temp.cmp('{"fingerprint":["ABC"]}')$$), '22023:INVALID_FILTER', 'a malformed fingerprint');
SELECT is(pg_temp.cmp(jsonb_build_object('fingerprint', jsonb_build_array(repeat('0', 64)))) ->> 'total', '0', 'an unknown fingerprint: nothing');
-- Existing callers: the six-argument call (positional and named, as PostgREST sends it) still resolves.
SELECT is(public.audit_compare(current_setting('test.project')::uuid, current_setting('test.a')::uuid, current_setting('test.b')::uuid,
  '{}', NULL, 5) ->> 'sort', 'class', 'positional call without sort: class order');
SELECT is(public.audit_compare(p_project_id => current_setting('test.project')::uuid, p_base_run_id => current_setting('test.a')::uuid,
  p_run_id => current_setting('test.b')::uuid) ->> 'status', 'ok', 'named call without the optional arguments');
SELECT is((SELECT count(*)::integer FROM pg_proc WHERE proname = 'audit_compare' AND pronamespace = 'public'::regnamespace), 1,
  'exactly one audit_compare (no ambiguous overload)');
SET LOCAL ROLE anon;
SELECT is(pg_temp.errcode($$SELECT pg_temp.cmp('{}')$$), '42501:permission denied for function audit_compare', 'anon cannot compare');
SET LOCAL ROLE authenticated;
RESET ROLE;
UPDATE public.analysis_findings SET severity = 'medium' WHERE id = current_setting('test.title_p')::uuid;
UPDATE public.analysis_findings SET attribution = 'website'
WHERE id IN (current_setting('test.persist_b')::uuid, current_setting('test.desc_new_b')::uuid);
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"clerk_c_a","role":"authenticated"}', true);

-- Extractor change, unknown manifests --------------------------------------------------------------------
SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
SELECT set_config('test.c', pg_temp.run(current_setting('test.project')::uuid, 'site', '30 minutes', pg_temp.manifest('html-v4'))::text, true);
SELECT pg_temp.page(current_setting('test.c')::uuid, '/p');
SELECT pg_temp.coverage(current_setting('test.c')::uuid);
SELECT set_config('test.n', pg_temp.run(current_setting('test.project')::uuid, 'site', '20 minutes', NULL)::text, true);
SELECT pg_temp.page(current_setting('test.n')::uuid, '/p');
SELECT set_config('test.f', pg_temp.run(current_setting('test.project')::uuid, 'site', '10 minutes', pg_temp.manifest('html-v3'), 'failed')::text, true);
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"clerk_c_a","role":"authenticated"}', true);
SELECT set_config('test.ext', public.audit_compare(current_setting('test.project')::uuid, current_setting('test.a')::uuid,
  current_setting('test.c')::uuid, '{}', NULL, 100)::text, true);
SELECT is(pg_temp.of(current_setting('test.ext')::jsonb, current_setting('test.title_p')), 'not_reassessed:extractor_changed',
  'head rules need the same extractor version');
SELECT ok(current_setting('test.ext')::jsonb -> 'coverage' -> 'limitations' ? 'extractor_changed', 'and the comparison says so');
SELECT set_config('test.unknown', public.audit_compare(current_setting('test.project')::uuid, current_setting('test.a')::uuid,
  current_setting('test.n')::uuid, '{}', NULL, 100)::text, true);
SELECT is(pg_temp.of(current_setting('test.unknown')::jsonb, current_setting('test.title_p')), 'not_reassessed:rule_version_unknown',
  'a run without a recorded manifest never shows resolved (no manifest is invented)');
SELECT ok(current_setting('test.unknown')::jsonb -> 'coverage' -> 'limitations' ? 'compared_rule_versions_unknown', 'limitation reported');
SELECT is((SELECT count(*)::integer FROM jsonb_array_elements(current_setting('test.unknown')::jsonb -> 'items') i
           WHERE i ->> 'class' IN ('resolved', 'new')), 0, 'nor new');

-- Incompatible pairs, cursor binding ------------------------------------------------------------------------
SELECT is(public.audit_compare(current_setting('test.project')::uuid, current_setting('test.b')::uuid, current_setting('test.a')::uuid)
  ->> 'reason', 'base_not_older', 'the base run must be the older one');
SELECT is(public.audit_compare(current_setting('test.project')::uuid, current_setting('test.a')::uuid, current_setting('test.f')::uuid)
  ->> 'reason', 'run_not_succeeded', 'failed runs are not compared');
SELECT is(public.audit_compare(current_setting('test.project')::uuid, current_setting('test.a')::uuid, current_setting('test.a')::uuid)
  ->> 'reason', 'same_run', 'a run is not compared with itself');
SELECT is(pg_temp.errcode(format($$SELECT public.audit_compare(%L::uuid, %L::uuid, %L::uuid, '{}', %L, 2)$$,
  current_setting('test.project'), current_setting('test.a'), current_setting('test.c'), current_setting('test.cursor'))),
  '22023:INVALID_CURSOR', 'a comparison cursor is bound to its compared run');
SELECT is(pg_temp.errcode(format($$SELECT public.audit_compare(%L::uuid, %L::uuid, %L::uuid, '{"class":["new"]}', %L, 2)$$,
  current_setting('test.project'), current_setting('test.a'), current_setting('test.b'), current_setting('test.cursor'))),
  '22023:INVALID_CURSOR', 'and to its filters');

-- Homepage runs (fixed v1 manifest) ---------------------------------------------------------------------------
SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
SELECT set_config('test.h1', pg_temp.run(current_setting('test.project')::uuid, 'homepage', '5 hours', NULL)::text, true);
SELECT set_config('test.h2', pg_temp.run(current_setting('test.project')::uuid, 'homepage', '4 hours', NULL)::text, true);
SELECT pg_temp.page(current_setting('test.h1')::uuid, '/', '{"http_status":500}');
SELECT pg_temp.page(current_setting('test.h2')::uuid, '/', '{"http_status":null}');
SELECT set_config('test.h_title', pg_temp.finding(current_setting('test.h1')::uuid, '/', 'metadata.title.missing')::text, true);
SELECT set_config('test.h_status', pg_temp.finding(current_setting('test.h1')::uuid, '/', 'availability.http_error')::text, true);
SELECT set_config('test.h_new', pg_temp.finding(current_setting('test.h2')::uuid, '/', 'headings.h1.missing')::text, true);
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"clerk_c_a","role":"authenticated"}', true);
SELECT set_config('test.home', public.audit_compare(current_setting('test.project')::uuid, current_setting('test.h1')::uuid,
  current_setting('test.h2')::uuid)::text, true);
SELECT is(current_setting('test.home')::jsonb -> 'runs' -> 'base' ->> 'manifest', 'homepage_v1', 'homepage runs use the fixed v1 manifest');
SELECT is(pg_temp.of(current_setting('test.home')::jsonb, current_setting('test.h_title')), 'resolved:page_reassessed',
  'the homepage engine evaluates every rule on each snapshot');
SELECT is(pg_temp.of(current_setting('test.home')::jsonb, current_setting('test.h_status')), 'not_reassessed:status_unknown',
  'no HTTP status observed: the status finding is not resolved');
SELECT is(pg_temp.of(current_setting('test.home')::jsonb, current_setting('test.h_new')), 'new:page_reassessed', 'homepage new finding');
SELECT is(public.audit_compare(current_setting('test.project')::uuid, current_setting('test.h2')::uuid, current_setting('test.b')::uuid)
  ->> 'reason', 'scope_differs', 'homepage and site runs are not compared');

-- M4.8a: history carries engine, manifest source and skipped pages; what was not recorded stays null ----------------
RESET ROLE;
UPDATE public.analysis_run_summaries SET pages_skipped = 3, crawl_limitations = '{"skipped_by_reason":{"robots":2,"limit":1}}'
WHERE run_id = current_setting('test.b')::uuid;
CREATE FUNCTION pg_temp.hist(p_run text) RETURNS jsonb LANGUAGE sql AS $$
  SELECT i FROM jsonb_array_elements(current_setting('test.history')::jsonb -> 'items') i WHERE i ->> 'id' = p_run $$;
GRANT EXECUTE ON FUNCTION pg_temp.hist(text) TO authenticated;
SET LOCAL ROLE authenticated;
SELECT set_config('test.history', public.audit_history(current_setting('test.project')::uuid, '{}', NULL, 100)::text, true);
SELECT is(pg_temp.hist(current_setting('test.b')) -> 'summary' -> 'skipped_by_reason', '{"robots": 2, "limit": 1}'::jsonb, 'skip reasons');
SELECT is(pg_temp.hist(current_setting('test.b')) -> 'summary' ->> 'pages_skipped', '3', 'skipped pages');
SELECT is(jsonb_build_array(pg_temp.hist(current_setting('test.b')) ->> 'engine_version', pg_temp.hist(current_setting('test.b')) ->> 'rule_manifest_source'),
  '["v2", "recorded"]'::jsonb, 'engine version and recorded manifest');
SELECT is(pg_temp.hist(current_setting('test.a')) -> 'summary' -> 'skipped_by_reason', 'null'::jsonb,
  'a summary written before skip reasons were recorded: unavailable, not {}');
SELECT is(pg_temp.hist(current_setting('test.n')) -> 'rule_manifest_source', 'null'::jsonb, 'a site run without a recorded manifest: null');
SELECT is(pg_temp.hist(current_setting('test.n')) -> 'summary', 'null'::jsonb, 'a run without a summary: no summary, no zeros');
SELECT is(pg_temp.hist(current_setting('test.h1')) ->> 'rule_manifest_source', 'homepage_v1', 'homepage runs: the fixed v1 manifest');

-- Fixed homepage manifest = the M2 engine (supabase/functions/_shared/analysis/rules.ts, twelve rules at v1)
SELECT is((SELECT array_agg(key ORDER BY key) FROM jsonb_object_keys(audit_internal.homepage_v1_manifest() -> 'rules') AS key),
  array['availability.http_error', 'content.thin', 'headings.h1.missing', 'headings.h1.multiple', 'headings.level_skipped',
    'links.internal.none', 'metadata.description.long', 'metadata.description.missing', 'metadata.description.short',
    'metadata.title.long', 'metadata.title.missing', 'metadata.title.short'], 'the twelve M2 homepage rules');

-- M4.6.1: evidence corrections (each reproduced on aff82f1 first) ---------------------------------------------------
SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
CREATE FUNCTION pg_temp.finding_as(p_run uuid, p_path text, p_rule text, p_subject text, p_attribution text) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE
  v_id uuid := pg_temp.finding(p_run, p_path, p_rule, p_subject);
BEGIN
  UPDATE public.analysis_findings SET attribution = p_attribution WHERE id = v_id;
  RETURN v_id;
END $$;
CREATE FUNCTION pg_temp.crawl(p_run uuid, p_path text, p_status text, p_skip text, p_source text DEFAULT 'link', p_in_sitemap boolean DEFAULT false)
RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.analysis_crawl_urls (run_id, project_id, organization_id, url, normalized_url, url_hash, source, depth, status, skip_reason,
    in_sitemap, page_id)
  SELECT r.id, r.project_id, r.organization_id, 'https://c.example' || p_path, 'https://c.example' || p_path, pg_temp.h('https://c.example' || p_path),
    p_source, 1, p_status, p_skip, p_in_sitemap, pg_temp.page_id(p_run, p_path) FROM public.analysis_runs r WHERE r.id = p_run $$;
SELECT set_config('test.x', pg_temp.run(current_setting('test.project')::uuid, 'site', '10 days', pg_temp.manifest('html-v3'))::text, true);
SELECT set_config('test.y', pg_temp.run(current_setting('test.project')::uuid, 'site', '9 days', pg_temp.manifest('html-v3'))::text, true);
SELECT pg_temp.coverage(current_setting('test.x')::uuid);
SELECT pg_temp.coverage(current_setting('test.y')::uuid);
-- Base run X: availability findings of each attribution, a fetch failure, robots, broken links, a canonical, sitemap.
SELECT pg_temp.page(current_setting('test.x')::uuid, path, patch) FROM (VALUES
  ('/', '{"own":200}'::jsonb), ('/r1', '{"http_status":404,"own":404}'), ('/r2', '{"http_status":404,"own":404}'),
  ('/r3', '{"http_status":404,"own":200}'), ('/r4', '{"http_status":404,"own":404}'), ('/r5', '{"http_status":404,"own":404}'),
  ('/r6', '{"http_status":404,"own":404}'), ('/r7', '{"http_status":404}'), ('/f1', '{"fetch_status":"failed","http_status":null}'),
  ('/f2', '{"fetch_status":"failed","http_status":null}'), ('/cn', '{"canonical_kind":"other","canonical_url":"https://c.example/tn"}'),
  ('/s1', '{}'), ('/s2', '{}')) AS v(path, patch);
SELECT set_config('test.x_' || ltrim(path, '/'), pg_temp.finding_as(current_setting('test.x')::uuid, path, 'availability.not_found', NULL, attribution)::text, true)
FROM (VALUES ('/r1', 'website'), ('/r2', 'website'), ('/r3', 'provider'), ('/r4', 'website'), ('/r5', 'website'), ('/r6', 'website'),
  ('/r7', 'unknown')) AS v(path, attribution);
SELECT set_config('test.x_' || ltrim(path, '/'), pg_temp.finding_as(current_setting('test.x')::uuid, path, 'availability.fetch_failed', NULL, 'website')::text, true)
FROM unnest(array['/f1', '/f2']) AS path;
SELECT set_config('test.x_rb_' || ltrim(dest, '/'), pg_temp.finding(current_setting('test.x')::uuid, NULL, 'indexability.blocked_by_robots_but_linked',
  pg_temp.subject('url', 'https://c.example' || dest))::text, true)
FROM unnest(array['/oos', '/html', '/lim', '/seed', '/redir', '/chk', '/pend']) AS dest;
SELECT set_config('test.x_bl_' || ltrim(dest, '/'), pg_temp.finding(current_setting('test.x')::uuid, NULL, 'links.internal.broken',
  pg_temp.subject('url', 'https://c.example' || dest))::text, true)
FROM unnest(array['/g1', '/g2', '/g3', '/g4']) AS dest;
SELECT pg_temp.affect(current_setting(key)::uuid, '{/}') FROM unnest(array['test.x_rb_oos', 'test.x_rb_html', 'test.x_rb_lim', 'test.x_rb_seed',
  'test.x_rb_redir', 'test.x_rb_chk', 'test.x_rb_pend', 'test.x_bl_g1', 'test.x_bl_g2', 'test.x_bl_g3', 'test.x_bl_g4']) AS key;
SELECT set_config('test.x_cn', pg_temp.finding(current_setting('test.x')::uuid, '/cn', 'canonical.points_to_non_200',
  pg_temp.subject('canonical', 'https://c.example/tn'))::text, true);
SELECT set_config('test.x_' || ltrim(path, '/'), pg_temp.finding(current_setting('test.x')::uuid, path, 'indexability.noindex_in_sitemap')::text, true)
FROM unnest(array['/s1', '/s2']) AS path;
SELECT set_config('test.x_o' || ltrim(path, '/'), pg_temp.finding(current_setting('test.x')::uuid, path, 'links.orphan_in_sitemap', 'orphan')::text, true)
FROM unnest(array['/s1', '/s2']) AS path;
SELECT pg_temp.crawl(current_setting('test.x')::uuid, path, 'fetched', NULL, 'link', true) FROM unnest(array['/s1', '/s2']) AS path;

-- Newer run Y.
SELECT pg_temp.page(current_setting('test.y')::uuid, path, patch) FROM (VALUES
  ('/', '{"own":200}'::jsonb),
  ('/r1', '{"http_status":200}'),               -- provider 200, our own request did not check
  ('/r2', '{"http_status":500,"own":404}'),     -- provider 500, our own request still 404
  ('/r3', '{"http_status":200,"own":200}'),     -- provider-attributed finding, both now 200
  ('/r4', '{"http_status":200,"own":200}'),     -- website finding, both now 200
  ('/r5', '{"http_status":404,"own":200}'),     -- provider still 404, own 200: attribution website -> provider
  ('/r6', '{"http_status":403,"own":403}'),     -- 404 replaced by 403
  ('/r7', '{"http_status":200}'),               -- unconfirmed finding, provider now 200
  ('/f1', '{"http_status":200}'), ('/f2', '{"http_status":200,"own":200}'),
  ('/g1', '{"http_status":200}'),               -- broken target crawled: provider 200, own not checked
  ('/g2', '{"http_status":200,"own":200}'),     -- broken target crawled: both 200
  ('/x2', '{"own":200}'), ('/other', '{"own":200,"signals":{"links":"truncated"}}'),
  ('/cn', '{"canonical_kind":"other","canonical_url":"https://c.example/tn"}'), ('/tn', '{"http_status":200}'),
  ('/s1', '{}'), ('/s2', '{}')) AS v(path, patch);
SELECT set_config('test.y_r5', pg_temp.finding_as(current_setting('test.y')::uuid, '/r5', 'availability.not_found', NULL, 'provider')::text, true);
SELECT set_config('test.y_r6', pg_temp.finding(current_setting('test.y')::uuid, '/r6', 'availability.access_restricted')::text, true);
SELECT pg_temp.crawl(current_setting('test.y')::uuid, dest, status, skip, source) FROM (VALUES
  ('/oos', 'skipped', 'out_of_scope', 'link'), ('/html', 'skipped', 'non_html', 'link'), ('/lim', 'skipped', 'limit', 'link'),
  ('/seed', 'pending', NULL, 'seed'), ('/redir', 'skipped', 'duplicate_redirect', 'redirect'), ('/pend', 'pending', NULL, 'sitemap'))
  AS v(dest, status, skip, source);
SELECT pg_temp.crawl(current_setting('test.y')::uuid, '/s1', 'fetched', NULL, 'link', false);
SELECT pg_temp.crawl(current_setting('test.y')::uuid, '/s2', 'fetched', NULL, 'link', true);
SELECT pg_temp.check(current_setting('test.y')::uuid, '/chk', 'reachable');
-- "/" still links to every robots destination and to /g1 /g2; /x2 links to /g4; nothing links to /g3.
SELECT pg_temp.link(current_setting('test.y')::uuid, '/', dest) FROM unnest(array['/oos', '/html', '/lim', '/seed', '/redir', '/chk', '/pend', '/g1', '/g2']) AS dest;
SELECT pg_temp.link(current_setting('test.y')::uuid, '/x2', '/g4');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"clerk_c_a","role":"authenticated"}', true);
SELECT set_config('test.xy', public.audit_compare(current_setting('test.project')::uuid, current_setting('test.x')::uuid,
  current_setting('test.y')::uuid, '{}', NULL, 100)::text, true);
SELECT is(pg_temp.of(current_setting('test.xy')::jsonb, current_setting('test.x_r1')), 'not_reassessed:own_status_not_checked',
  'a provider-only 200 does not resolve a website-confirmed 404 (reproduced: was resolved)');
SELECT is(pg_temp.of(current_setting('test.xy')::jsonb, current_setting('test.x_r2')), 'not_reassessed:status_still_observed',
  'our own request still answers 404: not resolved, whatever the provider saw (reproduced: was resolved)');
SELECT is(pg_temp.of(current_setting('test.xy')::jsonb, current_setting('test.x_r3')), 'resolved:availability_restored',
  'a provider-attributed 404 is restored by a provider 200');
SELECT is(pg_temp.of(current_setting('test.xy')::jsonb, current_setting('test.x_r4')), 'resolved:availability_restored_confirmed',
  'a website-confirmed 404 is restored when our own request and the provider both answer 2xx');
SELECT is(pg_temp.of(current_setting('test.xy')::jsonb, current_setting('test.x_r5')), 'persistent:-', 'still reported, now by the provider only');
SELECT is((SELECT (item ->> 'base_attribution') || '->' || (item ->> 'attribution') FROM jsonb_array_elements(current_setting('test.xy')::jsonb -> 'items') item
           WHERE item ->> 'base_finding_id' = current_setting('test.x_r5')), 'website->provider', 'the attribution change is visible on the item');
SELECT is((current_setting('test.xy')::jsonb -> 'counts' ->> 'attribution_changed')::integer, 1, 'and counted');
SELECT is(pg_temp.of(current_setting('test.xy')::jsonb, current_setting('test.x_r6')), 'superseded:different_failure',
  'a 404 that is now a 403 is superseded, not a restored page');
SELECT is(pg_temp.of(current_setting('test.xy')::jsonb, current_setting('test.y_r6')), 'new:different_failure', 'the 403 is new');
SELECT is(pg_temp.of(current_setting('test.xy')::jsonb, current_setting('test.x_r7')), 'resolved:availability_restored',
  'an unconfirmed (unknown) 404 is restored by the source that reported it');
SELECT is(pg_temp.of(current_setting('test.xy')::jsonb, current_setting('test.x_f1')), 'not_reassessed:own_status_not_checked',
  'a website fetch failure needs our own request to answer');
SELECT is(pg_temp.of(current_setting('test.xy')::jsonb, current_setting('test.x_f2')), 'resolved:page_fetched', 'fetched, both answered');
SELECT is(pg_temp.of(current_setting('test.xy')::jsonb, current_setting('test.x_rb_oos')), 'not_reassessed:robots_not_evaluated',
  'out_of_scope rows are recorded before any robots check (reproduced: was resolved)');
SELECT is(pg_temp.of(current_setting('test.xy')::jsonb, current_setting('test.x_rb_html')), 'not_reassessed:robots_not_evaluated',
  'non_html rows likewise (reproduced: was resolved)');
SELECT is(pg_temp.of(current_setting('test.xy')::jsonb, current_setting('test.x_rb_seed')), 'not_reassessed:robots_not_evaluated',
  'an unclaimed seed was never robots-checked');
SELECT is(pg_temp.of(current_setting('test.xy')::jsonb, current_setting('test.x_rb_redir')), 'not_reassessed:robots_not_evaluated',
  'redirect targets are recorded without a robots check');
SELECT is(pg_temp.of(current_setting('test.xy')::jsonb, current_setting('test.x_rb_lim')), 'resolved:robots_allows_destination',
  'eligible at discovery, then skipped at the page limit: allowed');
SELECT is(pg_temp.of(current_setting('test.xy')::jsonb, current_setting('test.x_rb_pend')), 'resolved:robots_allows_destination',
  'a pending (eligible) row: allowed');
SELECT is(pg_temp.of(current_setting('test.xy')::jsonb, current_setting('test.x_rb_chk')), 'resolved:robots_allows_destination',
  'a conclusive link check: robots were evaluated before the request');
SELECT is(pg_temp.of(current_setting('test.xy')::jsonb, current_setting('test.x_bl_g1')), 'not_reassessed:destination_not_reassessed',
  'a provider-only 200 does not resolve a twice-confirmed broken link (reproduced: was resolved)');
SELECT is(pg_temp.of(current_setting('test.xy')::jsonb, current_setting('test.x_bl_g2')), 'resolved:destination_available',
  'our own request and the provider both answered 2xx');
SELECT is(pg_temp.of(current_setting('test.xy')::jsonb, current_setting('test.x_bl_g3')), 'not_reassessed:link_coverage_incomplete',
  'no remaining link, but one fetched page''s links are incomplete: removal is not established');
SELECT is(pg_temp.of(current_setting('test.xy')::jsonb, current_setting('test.x_bl_g4')), 'not_reassessed:destination_not_reassessed',
  'another page of the newer run still links to it');
SELECT is(pg_temp.of(current_setting('test.xy')::jsonb, current_setting('test.x_cn')), 'not_reassessed:destination_not_reassessed',
  'the canonical target answered 200 to the provider only');
SELECT is(pg_temp.of(current_setting('test.xy')::jsonb, current_setting('test.x_s1')), 'not_reassessed:sitemap_membership_unverifiable',
  'not marked as listed: a sitemap file may have failed, so removal from the sitemap is never inferred');
SELECT is(pg_temp.of(current_setting('test.xy')::jsonb, current_setting('test.x_s2')), 'resolved:listed_and_reassessed',
  'still listed, head reassessed, no longer noindex');
SELECT is(pg_temp.of(current_setting('test.xy')::jsonb, current_setting('test.x_os1')), 'not_reassessed:sitemap_membership_unverifiable',
  'an orphan candidate no longer marked as listed: the sitemap file may have failed (found in review: was resolved)');
SELECT is(pg_temp.of(current_setting('test.xy')::jsonb, current_setting('test.x_os2')), 'resolved:orphan_rule_evaluated',
  'still listed, orphan rule evaluated with full coverage, no candidate: resolved');
RESET ROLE;
UPDATE public.analysis_runs SET sitemap_truncated = true WHERE id = current_setting('test.y')::uuid;
SET LOCAL ROLE authenticated;
SELECT is(pg_temp.of(public.audit_compare(current_setting('test.project')::uuid, current_setting('test.x')::uuid,
  current_setting('test.y')::uuid, '{}', NULL, 100), current_setting('test.x_s2')), 'not_reassessed:sitemap_membership_unverifiable',
  'a truncated sitemap read in the newer run supports no sitemap-based resolution');
RESET ROLE;
UPDATE public.analysis_runs SET sitemap_truncated = false WHERE id = current_setting('test.y')::uuid;

-- M4.6.1 final safeguards (each reproduced on ba66e7c first): only 2xx establishes availability, and link removal
-- needs every page of the newer run to have yielded its links.
SET LOCAL ROLE service_role;
SELECT set_config('test.p', pg_temp.run(current_setting('test.project')::uuid, 'site', '8 days', pg_temp.manifest('html-v3'))::text, true);
SELECT set_config('test.q', pg_temp.run(current_setting('test.project')::uuid, 'site', '7 days', pg_temp.manifest('html-v3'))::text, true);
SELECT pg_temp.coverage(current_setting('test.p')::uuid);
SELECT pg_temp.coverage(current_setting('test.q')::uuid);
SELECT pg_temp.page(current_setting('test.p')::uuid, path, patch) FROM (VALUES
  ('/', '{"own":200}'::jsonb), ('/a1', '{"http_status":404,"own":404}'), ('/a2', '{"http_status":404,"own":404}'),
  ('/a3', '{"http_status":404,"own":404}'), ('/a4', '{"http_status":404,"own":404}'), ('/a5', '{"http_status":404}'),
  ('/f3', '{"fetch_status":"failed","http_status":null}'), ('/f4', '{"fetch_status":"failed","http_status":null}')) AS v(path, patch);
SELECT set_config('test.p_' || ltrim(path, '/'), pg_temp.finding_as(current_setting('test.p')::uuid, path, 'availability.not_found', NULL, attribution)::text, true)
FROM (VALUES ('/a1', 'website'), ('/a2', 'website'), ('/a3', 'website'), ('/a4', 'website'), ('/a5', 'provider')) AS v(path, attribution);
SELECT set_config('test.p_' || ltrim(path, '/'), pg_temp.finding_as(current_setting('test.p')::uuid, path, 'availability.fetch_failed', NULL, attribution)::text, true)
FROM (VALUES ('/f3', 'website'), ('/f4', 'provider')) AS v(path, attribution);
SELECT set_config('test.p_gone', pg_temp.finding(current_setting('test.p')::uuid, NULL, 'links.internal.broken',
  pg_temp.subject('url', 'https://c.example/gone'))::text, true);
SELECT pg_temp.affect(current_setting('test.p_gone')::uuid, '{/}');
SELECT pg_temp.page(current_setting('test.q')::uuid, path, patch) FROM (VALUES
  ('/', '{"own":200}'::jsonb),
  ('/a1', '{"http_status":301,"own":301}'),     -- an unresolved redirect, seen by both
  ('/a2', '{"http_status":200,"own":302}'),     -- provider 200, our own request stopped at a redirect
  ('/a3', '{"http_status":103,"own":103}'),     -- an informational status
  ('/a4', '{"http_status":200,"own":200}'),     -- control: both 2xx
  ('/a5', '{"http_status":304}'),               -- provider-attributed, provider now 304
  ('/f3', '{"http_status":200,"own":302}'), ('/f4', '{"http_status":302}'),
  ('/down', '{"http_status":503,"own":503,"signals":{"links":"unavailable"}}')) AS v(path, patch);
SET LOCAL ROLE authenticated;
SELECT set_config('test.pq', public.audit_compare(current_setting('test.project')::uuid, current_setting('test.p')::uuid,
  current_setting('test.q')::uuid, '{}', NULL, 100)::text, true);
SELECT is(pg_temp.of(current_setting('test.pq')::jsonb, current_setting('test.p_a1')), 'not_reassessed:status_inconclusive',
  'an unresolved 301 does not restore a website-confirmed 404 (reproduced: was resolved)');
SELECT is(pg_temp.of(current_setting('test.pq')::jsonb, current_setting('test.p_a2')), 'not_reassessed:status_inconclusive',
  'our own request stopped at a redirect: not confirmed (reproduced: was resolved)');
SELECT is(pg_temp.of(current_setting('test.pq')::jsonb, current_setting('test.p_a3')), 'not_reassessed:status_inconclusive',
  'an informational 1xx status restores nothing (reproduced: was resolved)');
SELECT is(pg_temp.of(current_setting('test.pq')::jsonb, current_setting('test.p_a4')), 'resolved:availability_restored_confirmed',
  'both 2xx: restored');
SELECT is(pg_temp.of(current_setting('test.pq')::jsonb, current_setting('test.p_a5')), 'not_reassessed:status_inconclusive',
  'a provider 304 does not restore a provider-attributed 404 (reproduced: was resolved)');
SELECT is(pg_temp.of(current_setting('test.pq')::jsonb, current_setting('test.p_f3')), 'not_reassessed:status_inconclusive',
  'a website fetch failure needs our own request to answer 2xx (reproduced: was resolved)');
SELECT is(pg_temp.of(current_setting('test.pq')::jsonb, current_setting('test.p_f4')), 'not_reassessed:status_inconclusive',
  'a provider 302 is not a fetched page (reproduced: was resolved)');
SELECT is(pg_temp.of(current_setting('test.pq')::jsonb, current_setting('test.p_gone')), 'not_reassessed:link_coverage_incomplete',
  'a page of the newer run answered 503 and yielded no links: removal is not established (reproduced: was resolved)');
RESET ROLE;
-- Without the 503 page (and the 1xx / 3xx pages above, whose links are equally unknown) the newer run's link coverage
-- is complete; a failed page or a 401 page breaks it again.
DELETE FROM public.analysis_pages WHERE run_id = current_setting('test.q')::uuid AND http_status IS NOT NULL
  AND http_status NOT BETWEEN 200 AND 299;
SET LOCAL ROLE authenticated;
SELECT is(pg_temp.of(public.audit_compare(current_setting('test.project')::uuid, current_setting('test.p')::uuid,
  current_setting('test.q')::uuid, '{}', NULL, 100), current_setting('test.p_gone')), 'resolved:links_removed',
  'every page of the newer run yielded its links and none links to the target: removed');
SET LOCAL ROLE service_role;
SELECT pg_temp.page(current_setting('test.q')::uuid, '/lost', '{"fetch_status":"failed","http_status":null,"signals":{"links":"unavailable"}}');
SET LOCAL ROLE authenticated;
SELECT is(pg_temp.of(public.audit_compare(current_setting('test.project')::uuid, current_setting('test.p')::uuid,
  current_setting('test.q')::uuid, '{}', NULL, 100), current_setting('test.p_gone')), 'not_reassessed:link_coverage_incomplete',
  'a failed page in the newer run (even with partial unset) leaves link coverage incomplete');
RESET ROLE;
UPDATE public.analysis_pages SET http_status = 401, fetch_status = 'fetched'
WHERE id = pg_temp.page_id(current_setting('test.q')::uuid, '/lost');
SET LOCAL ROLE authenticated;
SELECT is(pg_temp.of(public.audit_compare(current_setting('test.project')::uuid, current_setting('test.p')::uuid,
  current_setting('test.q')::uuid, '{}', NULL, 100), current_setting('test.p_gone')), 'not_reassessed:link_coverage_incomplete',
  'an access-restricted page yields no links: coverage incomplete');
RESET ROLE;
UPDATE public.analysis_pages SET http_status = 410, signal_status = signal_status || '{"links":"collected"}'
WHERE id = pg_temp.page_id(current_setting('test.q')::uuid, '/lost');
SET LOCAL ROLE authenticated;
SELECT is(pg_temp.of(public.audit_compare(current_setting('test.project')::uuid, current_setting('test.p')::uuid,
  current_setting('test.q')::uuid, '{}', NULL, 100), current_setting('test.p_gone')), 'resolved:links_removed',
  'a page that is gone (410) has no links to miss');
SET LOCAL ROLE service_role;
SELECT pg_temp.crawl(current_setting('test.q')::uuid, '/deep', 'skipped', 'depth', 'link');
SET LOCAL ROLE authenticated;
SELECT is(pg_temp.of(public.audit_compare(current_setting('test.project')::uuid, current_setting('test.p')::uuid,
  current_setting('test.q')::uuid, '{}', NULL, 100), current_setting('test.p_gone')), 'not_reassessed:link_coverage_incomplete',
  'an in-scope page left unvisited at the depth limit (not counted in "partial") may hold the link (reproduced: was resolved)');
RESET ROLE;

-- Performance guard: the per-finding helpers are inlined (a subquery in their body stops inlining; M4.6.1 measured
-- 12,900 + 19,380 non-inlined calls doubling a 300 x 300 comparison).
CREATE FUNCTION pg_temp.plan(p_sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE line text; result text := '';
BEGIN
  FOR line IN EXECUTE 'EXPLAIN (VERBOSE, COSTS OFF) ' || p_sql LOOP result := result || line || E'\n'; END LOOP;
  RETURN result;
END $$;
GRANT EXECUTE ON FUNCTION pg_temp.plan(text) TO authenticated;
SET LOCAL ROLE authenticated;
SELECT unalike(pg_temp.plan($$SELECT audit_internal.reassessment(NULL, 'r', 1, NULL, NULL, 'website', r, '{}', true, e,
    NULL::audit_internal.page_facts, NULL, true) FROM public.analysis_runs r, audit_internal.rule_evidence e$$),
  '%audit_internal.reassessment(%', 'reassessment is inlined into the comparison query');
SELECT unalike(pg_temp.plan($$SELECT audit_internal.page_gap(NULL::audit_internal.page_facts, e.signals_required)
    FROM audit_internal.rule_evidence e$$), '%page_gap(%', 'page_gap is inlined');
SELECT unalike(pg_temp.plan($$SELECT audit_internal.status_evidence(NULL::audit_internal.page_facts, e.status_class, 'website')
    FROM audit_internal.rule_evidence e$$), '%status_evidence(%', 'status_evidence is inlined');

-- M4.8a: partial runs, masked projections, cross-project and mixed-tenant pairs -----------------------------------
SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
UPDATE public.analysis_runs SET partial = true WHERE id = current_setting('test.b')::uuid;
SELECT pg_temp.page(current_setting('test.b')::uuid, '/m?token=zq81secret', '{}');
SELECT pg_temp.finding(current_setting('test.b')::uuid, '/m?token=zq81secret', 'content.thin');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"clerk_c_a","role":"authenticated"}', true);
SELECT set_config('test.partial', public.audit_compare(current_setting('test.project')::uuid, current_setting('test.a')::uuid,
  current_setting('test.b')::uuid, '{}', NULL, 100)::text, true);
SELECT ok(current_setting('test.partial')::jsonb -> 'coverage' -> 'limitations' ? 'compared_run_partial',
  'a partial current run is reported as a limitation');
SELECT is(current_setting('test.partial')::jsonb -> 'runs' -> 'compared' ->> 'partial', 'true', 'and flagged on the run');
SELECT is((SELECT count(*)::integer FROM jsonb_array_elements(current_setting('test.partial')::jsonb -> 'items') i
  WHERE i ->> 'page_url' LIKE '%/m?token=***'), 1, 'the page URL is the masked projection');
SELECT unalike(current_setting('test.partial'), '%zq81secret%', 'no original URL value anywhere in the result');
SELECT is(public.audit_compare(current_setting('test.project')::uuid, current_setting('test.a')::uuid, current_setting('test.b')::uuid,
  '{"q":"zq81secret"}') ->> 'total', '0', 'search cannot find an original query value');
-- A second project of the same organization: its runs cannot be paired with this project's runs.
WITH p AS (INSERT INTO public.projects (organization_id, name, domain, normalized_url, verification_method)
  VALUES (current_setting('test.org')::uuid, 'Compare site 2', 'c2.example', 'https://c2.example/', 'html_meta') RETURNING id)
SELECT set_config('test.project2', (SELECT id::text FROM p), true);
SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
SELECT set_config('test.p2run', pg_temp.run(current_setting('test.project2')::uuid, 'site', '30 minutes', pg_temp.manifest('html-v3'))::text, true);
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"clerk_c_a","role":"authenticated"}', true);
SELECT is(public.audit_compare(current_setting('test.project')::uuid, current_setting('test.a')::uuid, current_setting('test.p2run')::uuid)
  ->> 'status', 'not_found', 'a run of another project of the same organization is not found');
SELECT is(public.audit_compare(current_setting('test.project2')::uuid, current_setting('test.a')::uuid, current_setting('test.p2run')::uuid)
  ->> 'status', 'not_found', 'nor through that project''s id');

-- Tenant isolation ----------------------------------------------------------------------------------------------
SELECT set_config('request.jwt.claims', '{"sub":"clerk_c_b","role":"authenticated"}', true);
SELECT is(public.audit_compare(current_setting('test.project')::uuid, current_setting('test.a')::uuid, current_setting('test.b')::uuid)
  ->> 'status', 'not_found', 'another organization cannot compare these runs');
SELECT is(public.audit_history(current_setting('test.project')::uuid) ->> 'status', 'not_found',
  'another organization cannot read the history');
-- Organization B's own project and run, paired with organization A's run: refused.
WITH p AS (INSERT INTO public.projects (organization_id, name, domain, normalized_url, verification_method)
  VALUES (current_setting('test.org_b')::uuid, 'Other site', 'o.example', 'https://o.example/', 'html_meta') RETURNING id)
SELECT set_config('test.project_b', (SELECT id::text FROM p), true);
SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
SELECT set_config('test.brun', pg_temp.run(current_setting('test.project_b')::uuid, 'site', '10 minutes', pg_temp.manifest('html-v3'))::text, true);
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"clerk_c_b","role":"authenticated"}', true);
SELECT is(public.audit_compare(current_setting('test.project_b')::uuid, current_setting('test.a')::uuid, current_setting('test.brun')::uuid)
  ->> 'status', 'not_found', 'a mixed pair (baseline from another organization) is not found');
SELECT set_config('request.jwt.claims', '{"sub":"clerk_c_a","role":"authenticated"}', true);
SELECT is(public.audit_compare(current_setting('test.project')::uuid, current_setting('test.a')::uuid, current_setting('test.brun')::uuid)
  ->> 'status', 'not_found', 'a mixed pair (current from another organization) is not found');

SELECT * FROM finish();
ROLLBACK;
