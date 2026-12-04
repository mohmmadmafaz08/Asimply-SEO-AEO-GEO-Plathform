-- M4.6.1 (part 3): read boundaries. Browser roles read only explicit column allowlists; original URLs, nested
-- evidence, link targets, robots files, worker lease tokens, provider identifiers and verification tokens are not
-- readable by them through any path (tables, embedded relationships, filters, sorts, statistics, RPCs).
--
-- Why column privileges, not views or security definer functions: table owners have BYPASSRLS, so owner-privileged
-- views or definer functions would bypass row-level security; security-invoker views need the same column
-- privileges anyway. With table-level SELECT revoked and only display columns granted, every invoker RPC is
-- structurally unable to read a raw value (a reference fails with 42501), and RLS stays the tenant boundary.
-- Table-level SELECT must be revoked first: a table-level grant would override any column-level restriction.

-- ---------------------------------------------------------------------------
-- Read functions on display columns (contracts unchanged; URLs now masked as described in part 1)
-- ---------------------------------------------------------------------------

-- Narrow row type: whole finding rows (finding.*) would need every column, including the raw ones.
drop function audit_internal.matching_findings(uuid, text[], text[], text[], text[], text, text, uuid, uuid, text);
create function audit_internal.matching_findings(
  p_run_id uuid, p_severities text[], p_categories text[], p_attributions text[], p_rules text[], p_origin text,
  p_scope text, p_page_id uuid, p_affects uuid, p_pattern text
)
returns table (id uuid, severity text, severity_rank smallint, category text, attribution text, origin text, rule_id text,
  title text, page_id uuid)
language sql
stable
as $$
  select finding.id, finding.severity, finding.severity_rank, finding.category, finding.attribution, finding.origin,
    finding.rule_id, finding.title, finding.page_id
  from public.analysis_findings as finding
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
    -- Search: title, rule id, or the masked URL of the finding's page or of a page it lists (never the original).
    and (p_pattern is null or finding.title ilike p_pattern or finding.rule_id ilike p_pattern
         or finding.page_id = any (array(select page.id from public.analysis_pages as page
                                         where page.run_id = p_run_id and page.url_display ilike p_pattern))
         or finding.id in (select affected.finding_id from public.analysis_finding_pages as affected
                           where affected.page_id = any (array(select page.id from public.analysis_pages as page
                                                               where page.run_id = p_run_id and page.url_display ilike p_pattern))));
$$;
revoke all on function audit_internal.matching_findings(uuid, text[], text[], text[], text[], text, text, uuid, uuid, text) from public, anon;
grant execute on function audit_internal.matching_findings(uuid, text[], text[], text[], text[], text, text, uuid, uuid, text)
  to authenticated, service_role;

create or replace function public.audit_findings(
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
        'severity', finding.severity, 'title', finding.title, 'description', finding.description_display,
        'recommendation', finding.recommendation_display, 'attribution', finding.attribution, 'origin', finding.origin, 'scope', finding.scope,
        'page', case when page.id is null then null else jsonb_build_object('id', page.id, 'url', page.url_display,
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

create or replace function public.audit_finding(p_project_id uuid, p_run_id uuid, p_finding_id uuid)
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
      'description', finding.description_display, 'recommendation', finding.recommendation_display,
      'attribution', finding.attribution, 'origin', finding.origin, 'scope', finding.scope,
      'evidence', finding.evidence_display, 'detected_at', finding.created_at,
      'page', case when page.id is null then null else jsonb_build_object('id', page.id, 'url', page.url_display,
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

create or replace function public.audit_finding_pages(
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
    select page.url_display into anchor_url from public.analysis_finding_pages as affected
      join public.analysis_pages as page on page.id = affected.page_id
      where affected.finding_id = p_finding_id and affected.page_id = anchor_id
        and (pattern is null or page.url_display ilike pattern);
    if anchor_url is null then
      perform audit_internal.fail('INVALID_CURSOR', 'the cursor row is no longer in this result');
    end if;
  end if;
  with matched as materialized (
    select page.id, page.url_display as url, page.http_status, coalesce(page.fetch_status, 'fetched') as fetch_status,
      page.title
    from public.analysis_finding_pages as affected join public.analysis_pages as page on page.id = affected.page_id
    where affected.finding_id = p_finding_id and (pattern is null or page.url_display ilike pattern)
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

create or replace function audit_internal.page_rows(p_run_id uuid)
returns table (id uuid, url text, final_url text, http_status integer, fetch_status text, status_class text, title text,
  indexability text, word_count integer, depth smallint, in_sitemap boolean, internal_link_count integer, external_link_count integer,
  fetched_at timestamptz, findings integer, site_findings integer)
language sql
stable
as $$
  -- Both counts are aggregated once per run and joined (a correlated count per page cost ~30 lookups each).
  select page.id, page.url_display, page.final_url_display, page.http_status,
    coalesce(page.fetch_status, 'fetched'), audit_internal.status_class(page.fetch_status, page.http_status), page.title,
    coalesce(page.indexability, 'not_collected'), page.word_count, page.depth, coalesce(crawl.in_sitemap, false),
    page.internal_link_count, page.external_link_count, page.fetched_at, coalesce(own.n, 0)::integer, coalesce(listed.n, 0)::integer
  from public.analysis_pages as page
  left join public.analysis_crawl_urls as crawl on crawl.run_id = page.run_id and crawl.url_hash = page.url_hash
  left join (select finding.page_id, count(*) as n from public.analysis_findings as finding
             where finding.run_id = p_run_id and finding.page_id is not null and finding.attribution = 'website'
             group by finding.page_id) as own on own.page_id = page.id
  left join (select affected.page_id, count(*) as n from public.analysis_findings as finding
             join public.analysis_finding_pages as affected on affected.finding_id = finding.id
             where finding.run_id = p_run_id and finding.page_id is null
             group by affected.page_id) as listed on listed.page_id = page.id
  where page.run_id = p_run_id;
$$;

create or replace function public.audit_page(p_project_id uuid, p_run_id uuid, p_page_id uuid)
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
  select jsonb_build_object('id', page.id, 'url', page.url_display, 'final_url', page.final_url_display,
      'http_status', page.http_status, 'fetch_status', coalesce(page.fetch_status, 'fetched'), 'fetch_error_code', page.fetch_error_code,
      'failure_attribution', page.failure_attribution, 'title', page.title, 'meta_description', page.meta_description,
      'headings', page.headings, 'internal_link_count', page.internal_link_count, 'external_link_count', page.external_link_count,
      'word_count', page.word_count, 'word_count_source', page.content_stats ->> 'word_count_source',
      'canonical_url', page.canonical_url_display, 'canonical_kind', page.canonical_kind,
      'indexability', page.indexability, 'indexability_reasons', to_jsonb(page.indexability_reasons), 'h1_count', page.h1_count,
      'lang', page.lang, 'depth', page.depth, 'inlinks_internal', page.inlinks_internal, 'signal_status', page.signal_status,
      'in_sitemap', coalesce(crawl.in_sitemap, false), 'fetched_at', page.fetched_at,
      'redirect_chain', page.redirect_chain_display,
      'findings', (select count(*) from public.analysis_findings as finding where finding.run_id = p_run_id and finding.page_id = page.id),
      'site_findings', (select count(*) from public.analysis_finding_pages as affected join public.analysis_findings as finding
        on finding.id = affected.finding_id where affected.page_id = page.id and finding.page_id is null))
  into item
  from public.analysis_pages as page
  left join public.analysis_crawl_urls as crawl on crawl.run_id = page.run_id and crawl.url_hash = page.url_hash
  where page.id = p_page_id and page.run_id = p_run_id;
  if item is null then
    return jsonb_build_object('status', 'not_found');
  end if;
  return jsonb_build_object('status', 'ok', 'snapshot', audit_internal.snapshot(run_row), 'page', item);
end;
$$;

create or replace function public.audit_link_targets(
  p_project_id uuid, p_run_id uuid, p_filters jsonb default '{}', p_sort text default 'url',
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
  filters jsonb := audit_internal.filters(p_filters, array['q', 'outcome']);
  pattern text := audit_internal.search_pattern(filters);
  outcomes text[] := audit_internal.text_list(filters, 'outcome', array['reachable', 'redirected', 'confirmed_broken',
    'access_restricted', 'rate_limited', 'temporarily_unreachable', 'robots_blocked', 'out_of_scope', 'budget_skipped',
    'unchecked', 'inconclusive', 'open']);
  sort text := coalesce(p_sort, 'url');
  page_size integer := audit_internal.page_limit(p_limit);
  binding text;
  anchor text;
  result jsonb;
begin
  if sort not in ('url', 'outcome') then
    perform audit_internal.fail('INVALID_SORT', 'sort must be url or outcome');
  end if;
  select * into run_row from public.analysis_runs where id = p_run_id and project_id = p_project_id;
  if run_row.id is null then
    return jsonb_build_object('status', 'not_found');
  end if;
  binding := audit_internal.binding(array['link_targets', p_project_id::text, p_run_id::text, pattern, array_to_string(outcomes, ','), sort]);
  anchor := audit_internal.cursor_anchor(p_cursor, 'link_targets', binding);
  if anchor is not null and anchor !~ '^[0-9]{1,18}$' then
    perform audit_internal.fail('INVALID_CURSOR', 'malformed cursor');
  end if;
  with matched as materialized (
    select checked.id, checked.url_display as url, checked.state, checked.outcome, checked.error_code,
      checked.http_status, checked.final_url_display as final_url, checked.broken_via_redirect, checked.requests,
      checked.observation_count as observations, checked.url_hash,
      case when sort = 'outcome' then coalesce(checked.outcome, 'zzz_open') else '' end as sort_key
    from public.analysis_url_checks as checked
    where checked.run_id = p_run_id
      and (outcomes is null or coalesce(checked.outcome, 'open') = any (outcomes))
      and (pattern is null or checked.url_display ilike pattern)
  ), anchor_row as (
    select sort_key, url, id from matched where anchor is not null and id = anchor::bigint
  ), page_rows as (
    select matched.*, row_number() over (order by sort_key, url, id) as position from matched
    where anchor is null or (sort_key, url, id) > (select a.sort_key, a.url, a.id from anchor_row as a)
    order by sort_key, url, id limit page_size + 1
  )
  select jsonb_build_object('status', 'ok', 'snapshot', audit_internal.snapshot(run_row), 'limit', page_size,
    'anchor_found', anchor is null or exists (select 1 from anchor_row),
    'total', (select count(*) from matched), 'returned', (select count(*) from page_rows where position <= page_size),
    'has_more', (select count(*) from page_rows) > page_size,
    'next_cursor', case when (select count(*) from page_rows) > page_size then audit_internal.cursor_encode('link_targets', binding,
      (select id::text from page_rows where position = page_size)) end,
    'items', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'url', url, 'state', state, 'outcome', outcome,
      'error_code', error_code, 'http_status', http_status, 'final_url', final_url, 'broken_via_redirect', broken_via_redirect,
      'requests', requests, 'observations', observations,
      'referring_pages', (select count(distinct link.page_id) from public.analysis_page_links as link
        join public.analysis_pages as page on page.id = link.page_id and page.fetch_status = 'fetched'
        where link.run_id = p_run_id and link.to_url_hash = page_rows.url_hash)) order by position)
      from page_rows where position <= page_size), '[]'::jsonb))
  into result;
  if not (result ->> 'anchor_found')::boolean then
    perform audit_internal.fail('INVALID_CURSOR', 'the cursor row is no longer in this result');
  end if;
  return result - 'anchor_found';
end;
$$;

create or replace function public.audit_link_referrers(
  p_project_id uuid, p_run_id uuid, p_check_id bigint, p_cursor text default null, p_limit integer default null
)
returns jsonb
language plpgsql
stable
set search_path = ''
set plan_cache_mode = force_custom_plan
as $$
declare
  run_row public.analysis_runs%rowtype;
  target_hash bytea;
  page_size integer := audit_internal.page_limit(p_limit);
  binding text;
  anchor_id uuid;
  result jsonb;
begin
  select * into run_row from public.analysis_runs where id = p_run_id and project_id = p_project_id;
  select url_hash into target_hash from public.analysis_url_checks where id = p_check_id and run_id = p_run_id;
  if run_row.id is null or target_hash is null then
    return jsonb_build_object('status', 'not_found');
  end if;
  binding := audit_internal.binding(array['link_referrers', p_project_id::text, p_run_id::text, p_check_id::text]);
  anchor_id := audit_internal.uuid_anchor(audit_internal.cursor_anchor(p_cursor, 'link_referrers', binding));
  with matched as materialized (
    select page.id, page.url_display as url, page.http_status, page.title, sum(link.occurrences)::integer as occurrences
    from public.analysis_page_links as link join public.analysis_pages as page on page.id = link.page_id
    where link.run_id = p_run_id and link.to_url_hash = target_hash and page.fetch_status = 'fetched'
    group by page.id
  ), anchor_row as (
    select url, id from matched where anchor_id is not null and id = anchor_id
  ), page_rows as (
    select matched.*, row_number() over (order by url, id) as position from matched
    where anchor_id is null or (url, id) > (select a.url, a.id from anchor_row as a)
    order by url, id limit page_size + 1
  )
  select jsonb_build_object('status', 'ok', 'snapshot', audit_internal.snapshot(run_row), 'limit', page_size,
    'anchor_found', anchor_id is null or exists (select 1 from anchor_row),
    'total', (select count(*) from matched), 'returned', (select count(*) from page_rows where position <= page_size),
    'has_more', (select count(*) from page_rows) > page_size,
    'next_cursor', case when (select count(*) from page_rows) > page_size then audit_internal.cursor_encode('link_referrers', binding,
      (select id::text from page_rows where position = page_size)) end,
    'items', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'url', url, 'http_status', http_status, 'title', title,
      'occurrences', occurrences) order by position) from page_rows where position <= page_size), '[]'::jsonb))
  into result;
  if not (result ->> 'anchor_found')::boolean then
    perform audit_internal.fail('INVALID_CURSOR', 'the cursor row is no longer in this result');
  end if;
  return result - 'anchor_found';
end;
$$;


-- Read-time redaction is replaced by the masked columns.
drop function audit_internal.redact_jsonb(jsonb, integer);
drop function audit_internal.redact_text(text);

-- ---------------------------------------------------------------------------
-- Column allowlists (browser roles: authenticated; anon has nothing)
-- ---------------------------------------------------------------------------

revoke all on table public.analysis_runs, public.analysis_run_summaries, public.analysis_pages, public.analysis_findings,
  public.analysis_finding_pages, public.analysis_url_checks, public.analysis_page_links, public.analysis_crawl_urls,
  public.analysis_crawl_robots, public.analysis_crawl_configs, public.analysis_page_images, public.analysis_entity_observations,
  public.analysis_page_questions, public.analysis_page_headings, public.analysis_structured_data, public.provider_usage,
  public.crawl_budget_reservations
  from anon, authenticated;

-- Runs and summaries: identifiers, states and counts only (error messages are the worker's own text).
grant select (id, project_id, organization_id, scope, page_limit, status, stage, pages_done, findings_count, requested_by, error_code,
  error_message, created_at, started_at, heartbeat_at, finished_at, pages_total, pages_failed, pages_skipped, partial, engine_version,
  robots_status, sitemap_urls_found, sitemap_truncated, rule_manifest)
  on public.analysis_runs to authenticated;
grant select (run_id, project_id, organization_id, pages_fetched, pages_failed, pages_skipped, findings_total, pages_with_findings,
  broken_links, duplicate_groups, findings_by_severity, findings_by_category, pages_by_status_class, pages_by_indexability, created_at,
  limitations_total, findings_by_attribution, pages_failed_by_attribution, link_targets_eligible, link_targets_planned,
  link_check_requests, link_checks_by_outcome, broken_links_via_redirect, site_rule_coverage, findings_by_rule,
  broken_link_source_pages, redirected_links, crawl_limitations, usage, page_findings, site_findings_stored, site_findings_omitted,
  site_findings_detected, error_target_source_pages)
  on public.analysis_run_summaries to authenticated;

-- Pages: masked URLs, keys, statuses, signal states and the page's own published text. Not: url, normalized_url,
-- final_url, canonical_url, redirect_chain, hreflang, social, head_source, meta_robots, x_robots_tag, content_hash,
-- simhash, structured_data_types, head_source_differs.
grant select (id, run_id, project_id, organization_id, http_status, title, meta_description, headings, internal_link_count,
  external_link_count, word_count, fetched_at, url_hash, depth, source, fetch_status, fetch_error_code, canonical_kind, indexability,
  indexability_reasons, lang, h1_count, inlinks_internal, content_stats, signal_status, failure_attribution,
  url_display, final_url_display, canonical_url_display, redirect_chain_display, url_key_hash, canonical_hash, hreflang_hashes,
  own_http_status)
  on public.analysis_pages to authenticated;

-- Findings: masked text and evidence. Not: description, recommendation, evidence.
grant select (id, run_id, page_id, project_id, organization_id, rule_id, rule_version, category, severity, title, created_at, scope,
  subject, fingerprint, severity_rank, attribution, origin, description_display, recommendation_display, evidence_display)
  on public.analysis_findings to authenticated;
grant select (finding_id, page_id, run_id, project_id, organization_id) on public.analysis_finding_pages to authenticated;

-- Link checks: masked URLs and outcomes. Not: url, final_url, observations (per-request URLs), lease_key.
grant select (id, run_id, project_id, organization_id, url_hash, http_status, method, attempts, error_code, checked_at, state, outcome,
  requests, confirm_after, linking_pages, broken_via_redirect, url_display, final_url_display, observation_count)
  on public.analysis_url_checks to authenticated;

-- Links and frontier: only what the comparison needs. Not: to_url, anchor_text, rel; url, normalized_url, lease_key.
grant select (id, run_id, project_id, organization_id, page_id, to_url_hash, is_internal, occurrences)
  on public.analysis_page_links to authenticated;
grant select (id, run_id, project_id, organization_id, url_hash, source, status, skip_reason, in_sitemap)
  on public.analysis_crawl_urls to authenticated;

-- Projects: the app reads exactly these (src/lib/api/workspaceDataSchema.ts projectColumns). Not: verification_token
-- (delivered once by the create-verification function; members never need to read it back) and business_context
-- (unused; business contexts live in public.business_contexts).
revoke select on table public.projects from anon, authenticated;
grant select (id, organization_id, name, domain, normalized_url, verification_status, verification_method, verified_at, last_crawl_at,
  pages_analysed, archived, created_at)
  on public.projects to authenticated;

-- ---------------------------------------------------------------------------
-- Default privileges: objects created later by the migration role are not exposed until a migration grants them
-- ---------------------------------------------------------------------------
-- Supabase's defaults grant ALL on new public tables and EXECUTE on new functions to anon and authenticated (and
-- functions to PUBLIC). Only the defaults of the migration role (postgres) can be changed here; supabase_admin's
-- defaults apply to platform-managed objects and are left as they are.
alter default privileges for role postgres in schema public revoke all on tables from anon, authenticated;
alter default privileges for role postgres in schema public revoke all on sequences from anon, authenticated;
alter default privileges for role postgres in schema public revoke all on functions from anon, authenticated;
alter default privileges for role postgres revoke execute on functions from public;