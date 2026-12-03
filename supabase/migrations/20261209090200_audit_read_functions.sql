-- M4.6 (part 3): server-side audit read functions (security invoker, row-level security applies).
--
-- Every function first reads the requested run of the requested project under the caller's RLS and
-- returns {"status": "not_found"} when it is not visible: other tenants, other projects and unknown ids
-- look the same. Lists return {status, items, total (exact, filtered), returned, limit, has_more,
-- next_cursor, snapshot}. snapshot is 'final' for finished runs and 'live' while a run is active (rows
-- can still change; counts are then not stable). Cursors are bound to the query type, project, run(s),
-- filters and sort, carry only the id of the last row shown, and that row's sort values are read again.

-- Rows of the run matching the finding filters (inlinable: no SET clause; names fully qualified).
create function audit_internal.matching_findings(
  p_run_id uuid, p_severities text[], p_categories text[], p_attributions text[], p_rules text[], p_origin text,
  p_scope text, p_page_id uuid, p_affects uuid, p_pattern text
)
returns setof public.analysis_findings
language sql
stable
as $$
  select finding.* from public.analysis_findings as finding
  where finding.run_id = p_run_id
    and (p_severities is null or finding.severity = any (p_severities))
    and (p_categories is null or finding.category = any (p_categories))
    and (p_attributions is null or finding.attribution = any (p_attributions))
    and (p_rules is null or finding.rule_id = any (p_rules))
    and (p_origin is null or finding.origin = p_origin)
    and (p_scope is null or finding.scope = p_scope)
    and (p_page_id is null or finding.page_id = p_page_id)
    and (p_affects is null or finding.id in (select affected.finding_id from public.analysis_finding_pages as affected
                                             where affected.page_id = p_affects))
    -- Search: title, rule id, or the redacted URL of the finding's page or of a page it lists. The run's pages
    -- (at most 300) are matched once; findings are then tested by membership.
    and (p_pattern is null or finding.title ilike p_pattern or finding.rule_id ilike p_pattern
         or finding.page_id = any (array(select page.id from public.analysis_pages as page
                                         where page.run_id = p_run_id and audit_internal.redact_text(page.url) ilike p_pattern))
         or finding.id in (select affected.finding_id from public.analysis_finding_pages as affected
                           where affected.page_id = any (array(select page.id from public.analysis_pages as page
                                                               where page.run_id = p_run_id
                                                                 and audit_internal.redact_text(page.url) ilike p_pattern))));
$$;

create type audit_internal.finding_query as (
  severities text[], categories text[], attributions text[], rules text[], origin text, scope text,
  page_id uuid, affects uuid, pattern text, normalized text
);

create function audit_internal.finding_query(p_filters jsonb)
returns audit_internal.finding_query
language plpgsql
immutable
set search_path = ''
as $$
declare
  filters jsonb := audit_internal.filters(p_filters,
    array['severity', 'category', 'attribution', 'rule', 'origin', 'scope', 'page_id', 'affects_page_id', 'q']);
  result audit_internal.finding_query;
begin
  result.severities := audit_internal.text_list(filters, 'severity', array['critical', 'high', 'medium', 'low']);
  result.categories := audit_internal.text_list(filters, 'category', array['availability', 'metadata', 'headings', 'links',
    'content', 'indexability', 'canonical', 'structured_data', 'international']);
  result.attributions := audit_internal.text_list(filters, 'attribution', array['website', 'provider', 'crawler_policy', 'unknown']);
  result.rules := audit_internal.text_list(filters, 'rule', null, '^[a-z0-9_.-]{1,80}$');
  result.origin := audit_internal.one_of(filters, 'origin', array['page_rule', 'site_rule']);
  result.scope := audit_internal.one_of(filters, 'scope', array['page', 'site']);
  result.page_id := audit_internal.uuid_param(filters, 'page_id');
  result.affects := audit_internal.uuid_param(filters, 'affects_page_id');
  result.pattern := audit_internal.search_pattern(filters);
  result.normalized := concat_ws('|', array_to_string(result.severities, ','), array_to_string(result.categories, ','),
    array_to_string(result.attributions, ','), array_to_string(result.rules, ','), result.origin, result.scope,
    result.page_id::text, result.affects::text, result.pattern);
  return result;
end;
$$;

create function audit_internal.snapshot(p_run public.analysis_runs)
returns text
language sql
immutable
set search_path = ''
as $$
  select case when p_run.status in ('succeeded', 'failed') then 'final' else 'live' end;
$$;

-- ---------------------------------------------------------------------------
-- Overview and facets
-- ---------------------------------------------------------------------------

create function public.audit_run_overview(p_project_id uuid, p_run_id uuid)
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
    'pages', (select jsonb_build_object('total', count(*), 'fetched', count(*) filter (where coalesce(fetch_status, 'fetched') = 'fetched'),
        'failed', count(*) filter (where fetch_status = 'failed'),
        'by_status_class', coalesce((select jsonb_object_agg(class, n) from (
          select audit_internal.status_class(fetch_status, http_status) as class, count(*) as n
          from public.analysis_pages where run_id = p_run_id group by 1) as h), '{}'))
      from public.analysis_pages where run_id = p_run_id),
    'link_targets', (select jsonb_build_object('total', count(*),
        'checked', count(*) filter (where outcome is not null and outcome not in ('unchecked', 'budget_skipped')),
        'unchecked', count(*) filter (where outcome is null or outcome in ('unchecked', 'budget_skipped')),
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

create function public.audit_finding_facets(p_project_id uuid, p_run_id uuid, p_filters jsonb default '{}')
returns jsonb
language plpgsql
stable
set search_path = ''
set plan_cache_mode = force_custom_plan
as $$
declare
  run_row public.analysis_runs%rowtype;
  q audit_internal.finding_query := audit_internal.finding_query(p_filters);
begin
  select * into run_row from public.analysis_runs where id = p_run_id and project_id = p_project_id;
  if run_row.id is null then
    return jsonb_build_object('status', 'not_found');
  end if;
  -- One pass (grouping sets) over the matching rows. set_id bits follow (severity, category, attribution,
  -- origin, rule_id): 15 = by severity, 23 = category, 27 = attribution, 29 = origin, 30 = rule, 31 = total.
  return (
    with grouped as materialized (
      select severity, category, attribution, origin, rule_id,
        grouping(severity, category, attribution, origin, rule_id) as set_id, count(*) as n
      from audit_internal.matching_findings(p_run_id, q.severities, q.categories, q.attributions, q.rules, q.origin, q.scope,
        q.page_id, q.affects, q.pattern)
      group by grouping sets ((severity), (category), (attribution), (origin), (rule_id), ())
    )
    select jsonb_build_object('status', 'ok', 'snapshot', audit_internal.snapshot(run_row),
      'total', coalesce((select n from grouped where set_id = 31), 0),
      'by_severity', coalesce((select jsonb_object_agg(severity, n) from grouped where set_id = 15), '{}'),
      'by_category', coalesce((select jsonb_object_agg(category, n) from grouped where set_id = 23), '{}'),
      'by_attribution', coalesce((select jsonb_object_agg(attribution, n) from grouped where set_id = 27), '{}'),
      'by_origin', coalesce((select jsonb_object_agg(origin, n) from grouped where set_id = 29), '{}'),
      'by_rule', coalesce((select jsonb_object_agg(rule_id, n) from grouped where set_id = 30), '{}'))
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Findings
-- ---------------------------------------------------------------------------

create function public.audit_findings(
  p_project_id uuid, p_run_id uuid, p_filters jsonb default '{}', p_sort text default 'severity',
  p_cursor text default null, p_limit integer default null
)
returns jsonb
language plpgsql
stable
set search_path = ''
set plan_cache_mode = force_custom_plan
as $$
declare
  run_row public.analysis_runs%rowtype;
  q audit_internal.finding_query := audit_internal.finding_query(p_filters);
  page_size integer := audit_internal.page_limit(p_limit);
  sort text := coalesce(p_sort, 'severity');
  binding text;
  anchor_id uuid;
  result jsonb;
begin
  if sort not in ('severity', 'title') then
    perform audit_internal.fail('INVALID_SORT', 'sort must be severity or title');
  end if;
  select * into run_row from public.analysis_runs where id = p_run_id and project_id = p_project_id;
  if run_row.id is null then
    return jsonb_build_object('status', 'not_found');
  end if;
  binding := audit_internal.binding(array['findings', p_project_id::text, p_run_id::text, q.normalized, sort]);
  anchor_id := audit_internal.uuid_anchor(audit_internal.cursor_anchor(p_cursor, 'findings', binding));
  -- One sort tuple (k1, k2, k3, id) serves both ORDER BY and the keyset comparison. Every key is NOT NULL
  -- (severity_rank is generated from a NOT NULL severity; title is NOT NULL); NULLS LAST is stated anyway.
  -- Only ids and sort keys are materialized; the returned rows' details are read afterwards by id.
  with matched as materialized (
    select finding.id,
      case when sort = 'severity' then finding.severity_rank else 0 end as k1, finding.title as k2,
      case when sort = 'title' then finding.severity_rank else 0 end as k3
    from audit_internal.matching_findings(p_run_id, q.severities, q.categories, q.attributions, q.rules, q.origin,
      q.scope, q.page_id, q.affects, q.pattern) as finding
  ), anchor_row as (
    select k1, k2, k3, id from matched where anchor_id is not null and id = anchor_id
  ), numbered as (
    select matched.*, row_number() over (order by k1 nulls last, k2 nulls last, k3 nulls last, id) as position
    from matched
    where anchor_id is null or (k1, k2, k3, id) > (select a.k1, a.k2, a.k3, a.id from anchor_row as a)
    order by k1 nulls last, k2 nulls last, k3 nulls last, id
    limit page_size + 1
  )
  select jsonb_build_object(
    'status', 'ok', 'snapshot', audit_internal.snapshot(run_row), 'limit', page_size,
    'anchor_found', anchor_id is null or exists (select 1 from anchor_row),
    'total', (select count(*) from matched),
    'returned', (select count(*) from numbered where position <= page_size),
    'has_more', (select count(*) from numbered) > page_size,
    'next_cursor', case when (select count(*) from numbered) > page_size then audit_internal.cursor_encode('findings', binding,
      (select id::text from numbered where position = page_size)) end,
    'items', coalesce((select jsonb_agg(jsonb_build_object(
        'id', finding.id, 'rule_id', finding.rule_id, 'rule_version', finding.rule_version, 'category', finding.category,
        'severity', finding.severity, 'title', finding.title, 'description', audit_internal.redact_text(finding.description),
        'recommendation', finding.recommendation, 'attribution', finding.attribution, 'origin', finding.origin, 'scope', finding.scope,
        'page', case when page.id is null then null else jsonb_build_object('id', page.id, 'url', audit_internal.redact_text(page.url),
          'http_status', page.http_status, 'fetch_status', coalesce(page.fetch_status, 'fetched')) end,
        'affected_pages', (select count(*) from public.analysis_finding_pages as affected where affected.finding_id = finding.id),
        'detected_at', finding.created_at) order by numbered.position)
      from numbered join public.analysis_findings as finding on finding.id = numbered.id
      left join public.analysis_pages as page on page.id = finding.page_id
      where numbered.position <= page_size), '[]'::jsonb))
  into result;
  if not (result ->> 'anchor_found')::boolean then
    perform audit_internal.fail('INVALID_CURSOR', 'the cursor row is no longer in this result');
  end if;
  return result - 'anchor_found';
end;
$$;

-- One finding with its bounded (stored at most 32 KB), redacted evidence.
create function public.audit_finding(p_project_id uuid, p_run_id uuid, p_finding_id uuid)
returns jsonb
language plpgsql
stable
set search_path = ''
set plan_cache_mode = force_custom_plan
as $$
declare
  run_row public.analysis_runs%rowtype;
  item jsonb;
begin
  select * into run_row from public.analysis_runs where id = p_run_id and project_id = p_project_id;
  if run_row.id is null then
    return jsonb_build_object('status', 'not_found');
  end if;
  select jsonb_build_object('id', finding.id, 'rule_id', finding.rule_id, 'rule_version', finding.rule_version,
      'category', finding.category, 'severity', finding.severity, 'title', finding.title,
      'description', audit_internal.redact_text(finding.description), 'recommendation', finding.recommendation,
      'attribution', finding.attribution, 'origin', finding.origin, 'scope', finding.scope,
      'evidence', audit_internal.redact_jsonb(finding.evidence), 'detected_at', finding.created_at,
      'page', case when page.id is null then null else jsonb_build_object('id', page.id, 'url', audit_internal.redact_text(page.url),
        'http_status', page.http_status, 'fetch_status', coalesce(page.fetch_status, 'fetched')) end,
      'affected_pages', (select count(*) from public.analysis_finding_pages as affected where affected.finding_id = finding.id))
  into item
  from public.analysis_findings as finding left join public.analysis_pages as page on page.id = finding.page_id
  where finding.id = p_finding_id and finding.run_id = p_run_id;
  if item is null then
    return jsonb_build_object('status', 'not_found');
  end if;
  return jsonb_build_object('status', 'ok', 'snapshot', audit_internal.snapshot(run_row), 'finding', item);
end;
$$;

-- Affected or referring pages of one finding (analysis_finding_pages), paginated by redacted URL.
create function public.audit_finding_pages(
  p_project_id uuid, p_run_id uuid, p_finding_id uuid, p_filters jsonb default '{}', p_cursor text default null,
  p_limit integer default null
)
returns jsonb
language plpgsql
stable
set search_path = ''
set plan_cache_mode = force_custom_plan
as $$
declare
  run_row public.analysis_runs%rowtype;
  filters jsonb := audit_internal.filters(p_filters, array['q']);
  pattern text := audit_internal.search_pattern(filters);
  page_size integer := audit_internal.page_limit(p_limit);
  binding text;
  anchor_id uuid;
  anchor_url text;
  result jsonb;
begin
  select * into run_row from public.analysis_runs where id = p_run_id and project_id = p_project_id;
  if run_row.id is null or not exists (select 1 from public.analysis_findings where id = p_finding_id and run_id = p_run_id) then
    return jsonb_build_object('status', 'not_found');
  end if;
  binding := audit_internal.binding(array['finding_pages', p_project_id::text, p_run_id::text, p_finding_id::text, pattern]);
  anchor_id := audit_internal.uuid_anchor(audit_internal.cursor_anchor(p_cursor, 'finding_pages', binding));
  if anchor_id is not null then
    select audit_internal.redact_text(page.url) into anchor_url from public.analysis_finding_pages as affected
      join public.analysis_pages as page on page.id = affected.page_id
      where affected.finding_id = p_finding_id and affected.page_id = anchor_id
        and (pattern is null or audit_internal.redact_text(page.url) ilike pattern);
    if anchor_url is null then
      perform audit_internal.fail('INVALID_CURSOR', 'the cursor row is no longer in this result');
    end if;
  end if;
  with matched as materialized (
    select page.id, audit_internal.redact_text(page.url) as url, page.http_status, coalesce(page.fetch_status, 'fetched') as fetch_status,
      page.title
    from public.analysis_finding_pages as affected join public.analysis_pages as page on page.id = affected.page_id
    where affected.finding_id = p_finding_id and (pattern is null or audit_internal.redact_text(page.url) ilike pattern)
  ), page_rows as (
    select *, row_number() over (order by url, id) as position from matched
    where anchor_id is null or (url, id) > (anchor_url, anchor_id)
    order by url, id limit page_size + 1
  )
  select jsonb_build_object('status', 'ok', 'snapshot', audit_internal.snapshot(run_row), 'limit', page_size,
    'total', (select count(*) from matched), 'returned', (select count(*) from page_rows where position <= page_size),
    'has_more', (select count(*) from page_rows) > page_size,
    'next_cursor', case when (select count(*) from page_rows) > page_size then audit_internal.cursor_encode('finding_pages', binding,
      (select id::text from page_rows where position = page_size)) end,
    'items', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'url', url, 'http_status', http_status, 'fetch_status', fetch_status,
      'title', title) order by position) from page_rows where position <= page_size), '[]'::jsonb))
  into result;
  return result;
end;
$$;
