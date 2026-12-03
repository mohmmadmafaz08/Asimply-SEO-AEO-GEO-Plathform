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
    word_count, depth, source, signal_status, content_stats, canonical_url, canonical_kind, hreflang)
  SELECT r.id, r.project_id, r.organization_id, 'https://c.example' || p_path, 'https://c.example' || p_path,
    pg_temp.h('https://c.example' || p_path), coalesce(p_patch ->> 'fetch_status', 'fetched'),
    CASE WHEN p_patch ? 'http_status' THEN (p_patch ->> 'http_status')::integer ELSE 200 END, 'Title', 300, 1, 'link',
    '{"rendered_head":"collected","source_head":"collected","response_headers":"collected","redirects":"collected","headings":"collected",
      "links":"collected","images":"collected","structured_data":"collected","questions":"collected","entities":"collected","content":"collected"}'::jsonb
      || coalesce(p_patch -> 'signals', '{}'),
    jsonb_build_object('extractor_version', 'html-v3', 'word_count_source', 'html', 'truncated_fields', '[]'::jsonb),
    p_patch ->> 'canonical_url', coalesce(p_patch ->> 'canonical_kind', 'self'), p_patch -> 'hreflang'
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

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"clerk_c_a","role":"authenticated"}', true);
SELECT set_config('test.org', public.create_organization('Compare Org', 'SMB')::text, true);
WITH p AS (INSERT INTO public.projects (organization_id, name, domain, normalized_url, verification_method)
  VALUES (current_setting('test.org')::uuid, 'Compare site', 'c.example', 'https://c.example/', 'html_meta') RETURNING id)
SELECT set_config('test.project', (SELECT id::text FROM p), true);
SELECT set_config('request.jwt.claims', '{"sub":"clerk_c_b","role":"authenticated"}', true);
SELECT public.create_organization('Compare Other Org', 'SMB');

SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
SELECT set_config('test.a', pg_temp.run(current_setting('test.project')::uuid, 'site', '3 hours', pg_temp.manifest('html-v3'))::text, true);
SELECT set_config('test.b', pg_temp.run(current_setting('test.project')::uuid, 'site', '1 hour', pg_temp.manifest('html-v3'))::text, true);

-- Base run A -------------------------------------------------------------------------------------------
SELECT pg_temp.page(current_setting('test.a')::uuid, path, patch) FROM (VALUES
  ('/', '{}'::jsonb), ('/p', '{}'), ('/q', '{}'), ('/f', '{}'), ('/s', '{}'), ('/dead', '{"http_status":404}'),
  ('/dead2', '{"http_status":404}'), ('/a', '{}'), ('/b', '{}'), ('/x', '{}'), ('/y', '{}'), ('/o', '{}'),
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
  ('/s', '{"signals":{"rendered_head":"unavailable"}}'), ('/dead', '{"http_status":500}'),
  ('/dead2', '{"http_status":null}'), ('/a', '{}'), ('/b', '{}'), ('/x', '{}'), ('/y', '{}'), ('/z', '{}'), ('/o', '{}'),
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
SELECT is(pg_temp.of(current_setting('test.result')::jsonb, current_setting('test.dead')), 'resolved:status_observed',
  'the 404 is gone (the page now answers 500: a different finding)');
SELECT is(pg_temp.of(current_setting('test.result')::jsonb, current_setting('test.server_b')), 'new:status_observed',
  'the 500 is new: the base run observed a status for the same page');
SELECT is(pg_temp.of(current_setting('test.result')::jsonb, current_setting('test.dead2')), 'not_reassessed:status_unknown',
  'no status observed');

-- Broken links: evidence about the same destination, or every referring page reassessed without the link
SELECT is(pg_temp.of(current_setting('test.result')::jsonb, current_setting('test.gone')), 'not_reassessed:destination_not_reassessed',
  'temporarily unreachable destination, still linked: not resolved');
SELECT is(pg_temp.of(current_setting('test.result')::jsonb, current_setting('test.gone2')), 'not_reassessed:destination_not_reassessed',
  'restricted destination, still linked: not resolved');
SELECT is(pg_temp.of(current_setting('test.result')::jsonb, current_setting('test.gone3')), 'resolved:destination_available',
  'the same destination is now reachable');
SELECT is(pg_temp.of(current_setting('test.result')::jsonb, current_setting('test.gone4')), 'resolved:links_removed',
  'every referring page reassessed with complete links, none links to it');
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
  '{"new": 2, "not_comparable_new": 2, "persistent": 1, "rule_changed": 1, "resolved": 8, "not_reassessed": 14}'::jsonb, 'counts per class');
SELECT is((current_setting('test.result')::jsonb -> 'counts' ->> 'total')::integer,
  (current_setting('test.result')::jsonb ->> 'total')::integer, 'unfiltered total equals the count');
SELECT is(current_setting('test.result')::jsonb -> 'coverage' -> 'limitations', '[]'::jsonb, 'no limitations between compatible runs');
SELECT is(public.audit_compare(current_setting('test.project')::uuid, current_setting('test.a')::uuid, current_setting('test.b')::uuid,
  '{"class":["resolved"]}') ->> 'total', '8', 'class filter');
SELECT is(pg_temp.walk(format($$SELECT public.audit_compare(%L::uuid, %L::uuid, %L::uuid, '{}', %%s, %%s)$$,
  current_setting('test.project'), current_setting('test.a'), current_setting('test.b')), 4),
  (SELECT string_agg(item ->> 'fingerprint', ',' ORDER BY n) FROM jsonb_array_elements(current_setting('test.result')::jsonb -> 'items')
   WITH ORDINALITY AS x(item, n)), 'pages of 4 visit every comparison row once, in order');
SELECT set_config('test.cursor', public.audit_compare(current_setting('test.project')::uuid, current_setting('test.a')::uuid,
  current_setting('test.b')::uuid, '{}', NULL, 2) ->> 'next_cursor', true);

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

-- Fixed homepage manifest = the M2 engine (supabase/functions/_shared/analysis/rules.ts, twelve rules at v1)
SELECT is((SELECT array_agg(key ORDER BY key) FROM jsonb_object_keys(audit_internal.homepage_v1_manifest() -> 'rules') AS key),
  array['availability.http_error', 'content.thin', 'headings.h1.missing', 'headings.h1.multiple', 'headings.level_skipped',
    'links.internal.none', 'metadata.description.long', 'metadata.description.missing', 'metadata.description.short',
    'metadata.title.long', 'metadata.title.missing', 'metadata.title.short'], 'the twelve M2 homepage rules');

-- Tenant isolation ----------------------------------------------------------------------------------------------
SELECT set_config('request.jwt.claims', '{"sub":"clerk_c_b","role":"authenticated"}', true);
SELECT is(public.audit_compare(current_setting('test.project')::uuid, current_setting('test.a')::uuid, current_setting('test.b')::uuid)
  ->> 'status', 'not_found', 'another organization cannot compare these runs');

SELECT * FROM finish();
ROLLBACK;
