-- M4.6 benchmark dataset for the server-side audit queries. LOCAL DATABASE ONLY.
--
-- Run as a superuser on the local stack (scripts/bench/audit-bench.mjs does this through `docker exec`).
-- Three isolated organizations (bench users bench_user_1..3), each with one project:
--   org 1: 40 homepage runs (history pagination), site runs of 10, 100 and two of 300 pages (the two
--          300-page runs share 80% of their findings: the maximum-size comparison);
--   org 2, org 3: one 300-page site run and 10 homepage runs each (isolation and table size).
-- A 300-page run holds 300 pages, 50 page findings per page (15,000), 1,000 site findings (one in a hundred
-- lists all 300 pages, the rest 1-10), 500 links per page (150,000), 200 link checks and a summary.
-- Every tenth page URL carries a session id, so redaction runs on realistic input.

\set ON_ERROR_STOP on

delete from public.organizations where name like 'Bench org %';

create function pg_temp.bench_run(p_org integer, p_project uuid, p_scope text, p_pages integer, p_page_findings integer,
  p_site_findings integer, p_links integer, p_checks integer, p_age interval, p_variant text)
returns uuid
language plpgsql
as $$
declare
  rid uuid;
  org_id uuid := (select organization_id from public.projects where id = p_project);
  host text := 'https://bench' || p_org || '.example';
  page_rules text[] := array['metadata.title.missing', 'metadata.title.long', 'metadata.title.short', 'metadata.description.missing',
    'metadata.description.long', 'metadata.description.short', 'headings.h1.missing', 'headings.h1.multiple', 'headings.level_skipped',
    'canonical.missing', 'canonical.multiple', 'canonical.invalid', 'canonical.points_elsewhere', 'structured_data.parse_error',
    'content.thin', 'indexability.noindex_in_sitemap', 'availability.redirect_chain', 'international.hreflang_invalid'];
  site_rules text[] := array['metadata.title.duplicate', 'metadata.description.duplicate', 'content.duplicate', 'content.near_duplicate',
    'links.internal.broken', 'links.internal.redirected', 'links.internal.to_unavailable_page', 'indexability.blocked_by_robots_but_linked',
    'international.hreflang_missing_return_link'];
  severities text[] := array['critical', 'high', 'medium', 'low'];
begin
  insert into public.analysis_runs (project_id, organization_id, requested_by, scope, page_limit, status, stage, pages_total, pages_done,
    started_at, finished_at, created_at, engine_version, rule_manifest, partial)
  values (p_project, org_id, 'bench_user_' || p_org, p_scope, greatest(p_pages, 1), 'succeeded', 'completed', p_pages, p_pages,
    now() - p_age, now() - p_age + interval '5 minutes', now() - p_age, case when p_scope = 'site' then 'v2' else 'v1' end,
    case when p_scope = 'site' then jsonb_build_object('engine', 'v2', 'extractor_version', 'html-v3',
      'rules', (select jsonb_object_agg(rule_id, 1) from audit_internal.rule_evidence)) end, false)
  returning id into rid;

  insert into public.analysis_pages (run_id, project_id, organization_id, url, normalized_url, url_hash, fetch_status, http_status, title,
    word_count, depth, source, indexability, signal_status, content_stats, canonical_kind)
  select rid, p_project, org_id, url, url, sha256(convert_to(url, 'UTF8')),
    case when i % 20 = 7 then 'failed' else 'fetched' end,
    case when i % 20 = 7 then null when i % 33 = 5 then 404 when i % 50 = 9 then 500 else 200 end,
    'Bench page ' || i, (i * 37) % 2000, least(i % 6, 5), 'link',
    (array['indexable', 'non_indexable', 'unknown'])[1 + i % 3],
    '{"rendered_head":"collected","source_head":"collected","response_headers":"collected","redirects":"collected","headings":"collected",
      "links":"collected","images":"collected","structured_data":"collected","questions":"collected","entities":"collected","content":"collected"}'::jsonb,
    '{"extractor_version":"html-v3","word_count_source":"html","truncated_fields":[]}'::jsonb, 'self'
  from generate_series(0, p_pages - 1) as i,
    lateral (select case when i = 0 then host || '/' when i % 10 = 3 then host || '/p/' || i || '?session_id=s' || i || '&lang=en'
                    else host || '/p/' || i end as url) as u;

  insert into public.analysis_crawl_urls (run_id, project_id, organization_id, url, normalized_url, url_hash, source, depth, status, page_id, in_sitemap)
  select rid, p_project, org_id, page.url, page.normalized_url, page.url_hash, page.source, page.depth, 'fetched', page.id, page.word_count % 3 = 0
  from public.analysis_pages as page where page.run_id = rid;

  -- Page findings: p_page_findings per fetched page (rule cycles, the subject keeps fingerprints unique). In the
  -- 'b' variant every fifth finding has another subject: it disappears from one run and appears in the other.
  insert into public.analysis_findings (run_id, page_id, project_id, organization_id, scope, rule_id, rule_version, category, severity,
    title, description, recommendation, evidence, subject, attribution, origin)
  select rid, page.id, p_project, org_id, 'page', rule, 1, split_part(rule, '.', 1), severities[1 + (k + n) % 4],
    'Bench finding ' || rule, 'Observed on ' || page.url || ' (evidence ' || k || ')', 'Fix it.',
    jsonb_build_object('url', page.url, 'k', k, 'chain', jsonb_build_array(jsonb_build_object('url', page.url, 'status', 301))),
    'k:' || k || case when (k + n) % 5 = 0 then ':' || p_variant else '' end,
    case when k % 25 = 0 then 'provider' else 'website' end, 'page_rule'
  from (select page.*, row_number() over (order by page.url) as n from public.analysis_pages as page
        where page.run_id = rid and page.fetch_status = 'fetched') as page,
    generate_series(1, p_page_findings) as k,
    lateral (select page_rules[1 + k % array_length(page_rules, 1)] as rule) as r;

  -- Site findings: groups (1-10 affected pages, every hundredth all pages) and link targets.
  insert into public.analysis_findings (run_id, project_id, organization_id, scope, rule_id, rule_version, category, severity,
    title, description, recommendation, evidence, subject, attribution, origin)
  select rid, p_project, org_id, 'site', rule, 1, split_part(rule, '.', 1), severities[1 + k % 4], 'Bench site finding ' || rule,
    'Pages share something (' || k || ')', 'Fix it.', jsonb_build_object('k', k),
    case when rule like 'links.%' or rule like 'indexability.%'
      then 'url:' || encode(sha256(convert_to(host || '/t/' || k || case when k % 5 = 0 then p_variant else '' end, 'UTF8')), 'hex')
      else 'group:' || k || case when k % 5 = 0 then p_variant else '' end end,
    'website', 'site_rule'
  from generate_series(1, p_site_findings) as k,
    lateral (select site_rules[1 + k % array_length(site_rules, 1)] as rule) as r;

  insert into public.analysis_finding_pages (finding_id, page_id, run_id, project_id, organization_id)
  select finding.id, page.id, rid, p_project, org_id
  from (select finding.id, row_number() over (order by finding.subject) as n from public.analysis_findings as finding
        where finding.run_id = rid and finding.scope = 'site') as finding
  join lateral (select page.id from public.analysis_pages as page where page.run_id = rid
                order by md5(page.id::text || finding.n) limit case when finding.n % 100 = 0 then p_pages else 1 + finding.n % 10 end) as page on true;

  -- Links: up to 50 to link-checked targets, then the other pages, then external URLs (distinct per page).
  insert into public.analysis_page_links (run_id, project_id, organization_id, page_id, to_url, to_url_hash, is_internal, occurrences)
  select rid, p_project, org_id, page.id, target, sha256(convert_to(target, 'UTF8')), j < least(50, p_checks) + p_pages, 1
  from (select page.id, row_number() over (order by page.url) - 1 as i from public.analysis_pages as page
        where page.run_id = rid and page.fetch_status = 'fetched') as page,
    generate_series(1, p_links) as j,
    lateral (select case when j <= least(50, p_checks) then host || '/t/' || ((page.i + j) % p_checks)
                         when j < least(50, p_checks) + p_pages then host || '/p/' || ((page.i + j) % p_pages)
                         else 'https://elsewhere.example/' || page.i || '/' || j end as target) as t;

  insert into public.analysis_url_checks (run_id, project_id, organization_id, url, url_hash, state, outcome, http_status, requests,
    observations, broken_via_redirect)
  select rid, p_project, org_id, host || '/t/' || k, sha256(convert_to(host || '/t/' || k, 'UTF8')), 'done', outcome,
    (array[200, 200, 404, 403, 503, null])[1 + k % 6], 1,
    case when outcome = 'confirmed_broken' then '[{},{}]'::jsonb else '[{}]'::jsonb end,
    case when outcome = 'confirmed_broken' then false end
  from generate_series(0, p_checks - 1) as k,
    lateral (select (array['reachable', 'redirected', 'confirmed_broken', 'access_restricted', 'temporarily_unreachable', 'unchecked'])[1 + k % 6]
             as outcome) as o;

  if p_scope = 'site' then
    insert into public.analysis_run_summaries (run_id, project_id, organization_id, site_rule_coverage, pages_fetched, pages_failed,
      findings_total, page_findings, site_findings_stored, site_findings_detected)
    select rid, p_project, org_id,
      (select jsonb_object_agg(rule_id, '{"status":"evaluated","evaluated":1,"findings":0,"skipped":{}}'::jsonb) from audit_internal.rule_evidence),
      (select count(*) from public.analysis_pages where analysis_pages.run_id = rid and fetch_status = 'fetched'),
      (select count(*) from public.analysis_pages where analysis_pages.run_id = rid and fetch_status = 'failed'),
      (select count(*) from public.analysis_findings where analysis_findings.run_id = rid),
      (select count(*) from public.analysis_findings where analysis_findings.run_id = rid and origin = 'page_rule'),
      p_site_findings, p_site_findings;
  end if;
  return rid;
end;
$$;

do $$
declare
  org_id uuid;
  project_id uuid;
  org integer;
begin
  for org in 1..3 loop
    insert into public.organizations (name, company_type, created_by) values ('Bench org ' || org, 'SMB', 'bench_user_' || org)
      returning id into org_id;
    insert into public.organization_members (organization_id, user_id, role) values (org_id, 'bench_user_' || org, 'owner');
    insert into public.projects (organization_id, name, domain, normalized_url, verification_method)
      values (org_id, 'Bench site ' || org, 'bench' || org || '.example', 'https://bench' || org || '.example/', 'html_meta')
      returning id into project_id;
    for i in 1..case when org = 1 then 40 else 10 end loop
      perform pg_temp.bench_run(org, project_id, 'homepage', 1, 8, 0, 20, 0, make_interval(days => 30 + i), 'h' || i);
    end loop;
    if org = 1 then
      perform pg_temp.bench_run(org, project_id, 'site', 10, 20, 50, 100, 200, interval '4 days', 's10');
      perform pg_temp.bench_run(org, project_id, 'site', 100, 30, 300, 200, 200, interval '3 days', 's100');
      perform pg_temp.bench_run(org, project_id, 'site', 300, 50, 1000, 500, 200, interval '2 days', 'a');
    end if;
    perform pg_temp.bench_run(org, project_id, 'site', 300, 50, 1000, 500, 200, interval '1 day', 'b');
  end loop;
end;
$$;

analyze public.analysis_runs, public.analysis_pages, public.analysis_findings, public.analysis_finding_pages,
  public.analysis_page_links, public.analysis_url_checks, public.analysis_crawl_urls, public.analysis_run_summaries;

select o.name, count(distinct r.id) as runs, (select count(*) from public.analysis_findings f where f.organization_id = o.id) as findings,
  (select count(*) from public.analysis_page_links l where l.organization_id = o.id) as links
from public.organizations o join public.analysis_runs r on r.organization_id = o.id
where o.name like 'Bench org %' group by o.id, o.name order by o.name;
