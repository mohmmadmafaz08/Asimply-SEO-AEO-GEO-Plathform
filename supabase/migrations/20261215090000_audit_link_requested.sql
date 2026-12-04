-- M4.8 Part A: link coverage stages. audit_run_overview.link_targets gains 'requested': planned targets for which at
-- least one request was attempted (analysis_url_checks.requests > 0). A target refused by robots.txt or the scope rules
-- before its first request has requests = 0; one refused only at a redirect hop was requested and is counted. Attempts
-- the SSRF-safe fetcher refused before connecting also count (requests records attempts, not answered requests).
-- Additive: every existing key is unchanged. Body otherwise identical to 20261212090000_audit_dashboard_projections.sql.
-- create or replace keeps the existing grants (authenticated, service_role; ADR 0005).

create or replace function public.audit_run_overview(p_project_id uuid, p_run_id uuid)
returns jsonb
language plpgsql
stable
set search_path = ''
set plan_cache_mode = force_custom_plan
as $$
declare
  run_row public.analysis_runs%rowtype;
  summary public.analysis_run_summaries%rowtype;
begin
  select * into run_row from public.analysis_runs where id = p_run_id and project_id = p_project_id;
  if run_row.id is null then
    return jsonb_build_object('status', 'not_found');
  end if;
  select * into summary from public.analysis_run_summaries where run_id = p_run_id;
  return jsonb_build_object(
    'status', 'ok', 'snapshot', audit_internal.snapshot(run_row),
    'run', jsonb_build_object('id', run_row.id, 'scope', run_row.scope, 'status', run_row.status, 'stage', run_row.stage,
      'partial', run_row.partial, 'pages_total', run_row.pages_total, 'error_code', run_row.error_code,
      'created_at', run_row.created_at, 'started_at', run_row.started_at, 'finished_at', run_row.finished_at,
      'engine_version', run_row.engine_version, 'rule_manifest_source', audit_internal.run_manifest(run_row) ->> 'source',
      'robots_status', run_row.robots_status, 'sitemap_urls_found', run_row.sitemap_urls_found, 'sitemap_truncated', run_row.sitemap_truncated),
    -- Counted now from stored rows (homepage runs and runs without a summary included).
    -- One pass over the run's findings (grouping sets): set 3 = (attribution, origin), 5 = (attribution,
    -- severity), 6 = (attribution, category). Severity and category counts are website findings only.
    'counts', (with grouped as materialized (
        select attribution, origin, severity, category, grouping(origin, severity, category) as set_id, count(*) as n
        from public.analysis_findings where run_id = p_run_id
        group by grouping sets ((attribution, origin), (attribution, severity), (attribution, category))
      )
      select jsonb_build_object(
        'findings_total', coalesce((select sum(n) from grouped where set_id = 3), 0),
        'website_findings', coalesce((select sum(n) from grouped where set_id = 3 and attribution = 'website'), 0),
        'limitations', coalesce((select sum(n) from grouped where set_id = 3 and attribution <> 'website'), 0),
        'page_findings', coalesce((select sum(n) from grouped where set_id = 3 and origin = 'page_rule'), 0),
        'site_findings', coalesce((select sum(n) from grouped where set_id = 3 and origin = 'site_rule'), 0),
        'by_severity', coalesce((select jsonb_object_agg(severity, n) from grouped where set_id = 5 and attribution = 'website'), '{}'),
        'by_category', coalesce((select jsonb_object_agg(category, n) from grouped where set_id = 6 and attribution = 'website'), '{}'),
        'by_attribution', coalesce((select jsonb_object_agg(attribution, n) from (select attribution, sum(n) as n from grouped
          where set_id = 3 group by attribution) as a), '{}'))),
    -- Page distributions in one pass over the run's pages (with their frontier row for sitemap membership).
    'pages', (with page_set as materialized (
        select audit_internal.status_class(page.fetch_status, page.http_status) as status_class,
          coalesce(page.fetch_status, 'fetched') as fetch_status, coalesce(page.indexability, 'not_collected') as indexability,
          coalesce(page.canonical_kind, 'not_collected') as canonical_kind, page.indexability_reasons,
          coalesce(crawl.in_sitemap, false) as in_sitemap
        from public.analysis_pages as page
        left join public.analysis_crawl_urls as crawl on crawl.run_id = page.run_id and crawl.url_hash = page.url_hash
        where page.run_id = p_run_id
      )
      select jsonb_build_object('total', count(*), 'fetched', count(*) filter (where fetch_status = 'fetched'),
        'failed', count(*) filter (where fetch_status = 'failed'),
        'by_status_class', coalesce((select jsonb_object_agg(status_class, n) from (
          select status_class, count(*) as n from page_set group by 1) as h), '{}'),
        'by_indexability', coalesce((select jsonb_object_agg(indexability, n) from (
          select indexability, count(*) as n from page_set group by 1) as i), '{}'),
        -- Pages per reason (a page with several reasons counts once under each).
        'by_indexability_reason', coalesce((select jsonb_object_agg(reason, n) from (
          select audit_internal.reason_key(reason) as reason, count(*) as n
          from page_set, unnest(page_set.indexability_reasons) as reason group by 1) as r), '{}'),
        'by_canonical_kind', coalesce((select jsonb_object_agg(canonical_kind, n) from (
          select canonical_kind, count(*) as n from page_set group by 1) as c), '{}'),
        'in_sitemap', count(*) filter (where in_sitemap))
      from page_set),
    'link_targets', (select jsonb_build_object('total', count(*),
        'checked', count(*) filter (where outcome is not null and outcome not in ('unchecked', 'budget_skipped')),
        'unchecked', count(*) filter (where outcome is null or outcome in ('unchecked', 'budget_skipped')),
        'requested', count(*) filter (where requests > 0),
        'by_outcome', coalesce((select jsonb_object_agg(coalesce(outcome, 'open'), n) from (select outcome, count(*) as n
          from public.analysis_url_checks where run_id = p_run_id group by outcome) as o), '{}'))
      from public.analysis_url_checks where run_id = p_run_id),
    -- Stored at aggregation (site runs that reached it); null otherwise.
    'summary', case when summary.run_id is null then null else jsonb_build_object(
      'pages_fetched', summary.pages_fetched, 'pages_failed', summary.pages_failed, 'pages_skipped', summary.pages_skipped,
      'pages_failed_by_attribution', summary.pages_failed_by_attribution, 'findings_total', summary.findings_total,
      'page_findings', summary.page_findings, 'site_findings_stored', summary.site_findings_stored,
      'site_findings_omitted', summary.site_findings_omitted, 'site_findings_detected', summary.site_findings_detected,
      'limitations_total', summary.limitations_total, 'findings_by_attribution', summary.findings_by_attribution,
      'site_rule_coverage', summary.site_rule_coverage, 'crawl_limitations', summary.crawl_limitations,
      'link_targets_eligible', summary.link_targets_eligible, 'link_targets_planned', summary.link_targets_planned,
      'link_checks_by_outcome', summary.link_checks_by_outcome, 'broken_links', summary.broken_links,
      'broken_links_via_redirect', summary.broken_links_via_redirect, 'broken_link_source_pages', summary.broken_link_source_pages,
      'error_target_source_pages', summary.error_target_source_pages, 'redirected_links', summary.redirected_links,
      'duplicate_groups', summary.duplicate_groups, 'usage', summary.usage) end);
end;
$$;
