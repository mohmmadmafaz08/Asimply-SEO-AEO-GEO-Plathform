-- M4.6 (part 4): pages, link targets, history, comparisons; grants for every audit function.

-- ---------------------------------------------------------------------------
-- Pages
-- ---------------------------------------------------------------------------

-- Pages of the run with display URL, sitemap membership and finding counts (inlinable).
create function audit_internal.page_rows(p_run_id uuid)
returns table (id uuid, url text, final_url text, http_status integer, fetch_status text, status_class text, title text,
  indexability text, word_count integer, depth smallint, in_sitemap boolean, internal_link_count integer, external_link_count integer,
  fetched_at timestamptz, findings integer, site_findings integer)
language sql
stable
as $$
  -- Both counts are aggregated once per run and joined (a correlated count per page cost ~30 lookups each).
  select page.id, audit_internal.redact_text(page.url), audit_internal.redact_text(page.final_url), page.http_status,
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

create function public.audit_pages(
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
  filters jsonb := audit_internal.filters(p_filters, array['q', 'status_class', 'indexability', 'fetch_status', 'in_sitemap', 'has_findings']);
  v_pattern text := audit_internal.search_pattern(filters);
  v_classes text[] := audit_internal.text_list(filters, 'status_class', array['2xx', '3xx', '4xx', '5xx', 'failed', 'unknown']);
  v_indexability text[] := audit_internal.text_list(filters, 'indexability', array['indexable', 'non_indexable', 'unknown', 'not_collected']);
  v_fetch_statuses text[] := audit_internal.text_list(filters, 'fetch_status', array['fetched', 'failed']);
  v_in_sitemap boolean := audit_internal.flag(filters, 'in_sitemap');
  v_has_findings boolean := audit_internal.flag(filters, 'has_findings');
  sort text := coalesce(p_sort, 'url');
  page_size integer := audit_internal.page_limit(p_limit);
  binding text;
  anchor_id uuid;
  anchor record;
  result jsonb;
begin
  if sort not in ('url', 'http_status', 'findings', 'words') then
    perform audit_internal.fail('INVALID_SORT', 'sort must be url, http_status, findings or words');
  end if;
  select * into run_row from public.analysis_runs where id = p_run_id and project_id = p_project_id;
  if run_row.id is null then
    return jsonb_build_object('status', 'not_found');
  end if;
  binding := audit_internal.binding(array['pages', p_project_id::text, p_run_id::text, v_pattern, array_to_string(v_classes, ','),
    array_to_string(v_indexability, ','), array_to_string(v_fetch_statuses, ','), v_in_sitemap::text, v_has_findings::text, sort]);
  anchor_id := audit_internal.uuid_anchor(audit_internal.cursor_anchor(p_cursor, 'pages', binding));
  with matched as materialized (
    select row.*,
      -- One sort key per sort; NULL statuses sort last (1000), descending counts as negatives.
      case sort when 'http_status' then coalesce(row.http_status, 1000) when 'findings' then -row.findings
        when 'words' then -row.word_count else 0 end as sort_key
    from audit_internal.page_rows(p_run_id) as row
    where (v_pattern is null or row.url ilike v_pattern or coalesce(row.title, '') ilike v_pattern)
      and (v_classes is null or row.status_class = any (v_classes))
      and (v_indexability is null or row.indexability = any (v_indexability))
      and (v_fetch_statuses is null or row.fetch_status = any (v_fetch_statuses))
      and (v_in_sitemap is null or row.in_sitemap = v_in_sitemap)
      and (v_has_findings is null or (row.findings + row.site_findings > 0) = v_has_findings)
  ), anchor_row as (
    select sort_key, url, id from matched where anchor_id is not null and id = anchor_id
  ), page_rows as (
    select matched.*, row_number() over (order by matched.sort_key, matched.url, matched.id) as position
    from matched
    where anchor_id is null or (matched.sort_key, matched.url, matched.id) > (select a.sort_key, a.url, a.id from anchor_row as a)
    order by matched.sort_key, matched.url, matched.id
    limit page_size + 1
  )
  select jsonb_build_object('status', 'ok', 'snapshot', audit_internal.snapshot(run_row), 'limit', page_size,
    'anchor_found', anchor_id is null or exists (select 1 from anchor_row),
    'total', (select count(*) from matched), 'returned', (select count(*) from page_rows where position <= page_size),
    'has_more', (select count(*) from page_rows) > page_size,
    'next_cursor', case when (select count(*) from page_rows) > page_size then audit_internal.cursor_encode('pages', binding,
      (select id::text from page_rows where position = page_size)) end,
    'items', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'url', url, 'final_url', final_url, 'http_status', http_status,
      'fetch_status', fetch_status, 'title', title, 'indexability', indexability, 'word_count', word_count, 'depth', depth,
      'in_sitemap', in_sitemap, 'internal_link_count', internal_link_count, 'external_link_count', external_link_count,
      'fetched_at', fetched_at, 'findings', findings, 'site_findings', site_findings) order by position)
      from page_rows where position <= page_size), '[]'::jsonb))
  into result;
  if not (result ->> 'anchor_found')::boolean then
    perform audit_internal.fail('INVALID_CURSOR', 'the cursor row is no longer in this result');
  end if;
  return result - 'anchor_found';
end;
$$;

-- One page: stored observations (measured or not collected), with finding counts. Its findings and the
-- site findings that list it are read through audit_findings (page_id / affects_page_id), paginated.
create function public.audit_page(p_project_id uuid, p_run_id uuid, p_page_id uuid)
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
  select jsonb_build_object('id', page.id, 'url', audit_internal.redact_text(page.url), 'final_url', audit_internal.redact_text(page.final_url),
      'http_status', page.http_status, 'fetch_status', coalesce(page.fetch_status, 'fetched'), 'fetch_error_code', page.fetch_error_code,
      'failure_attribution', page.failure_attribution, 'title', page.title, 'meta_description', page.meta_description,
      'headings', page.headings, 'internal_link_count', page.internal_link_count, 'external_link_count', page.external_link_count,
      'word_count', page.word_count, 'word_count_source', page.content_stats ->> 'word_count_source',
      'canonical_url', audit_internal.redact_text(page.canonical_url), 'canonical_kind', page.canonical_kind,
      'indexability', page.indexability, 'indexability_reasons', to_jsonb(page.indexability_reasons), 'h1_count', page.h1_count,
      'lang', page.lang, 'depth', page.depth, 'inlinks_internal', page.inlinks_internal, 'signal_status', page.signal_status,
      'in_sitemap', coalesce(crawl.in_sitemap, false), 'fetched_at', page.fetched_at,
      'redirect_chain', audit_internal.redact_jsonb(page.redirect_chain),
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

-- ---------------------------------------------------------------------------
-- Link targets
-- ---------------------------------------------------------------------------

create function public.audit_link_targets(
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
    select checked.id, audit_internal.redact_text(checked.url) as url, checked.state, checked.outcome, checked.error_code,
      checked.http_status, audit_internal.redact_text(checked.final_url) as final_url, checked.broken_via_redirect, checked.requests,
      jsonb_array_length(checked.observations) as observations, checked.url_hash,
      case when sort = 'outcome' then coalesce(checked.outcome, 'zzz_open') else '' end as sort_key
    from public.analysis_url_checks as checked
    where checked.run_id = p_run_id
      and (outcomes is null or coalesce(checked.outcome, 'open') = any (outcomes))
      and (pattern is null or audit_internal.redact_text(checked.url) ilike pattern)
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

-- Fetched pages of the run that link to one link target, paginated by redacted URL.
create function public.audit_link_referrers(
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
    select page.id, audit_internal.redact_text(page.url) as url, page.http_status, page.title, sum(link.occurrences)::integer as occurrences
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

-- ---------------------------------------------------------------------------
-- History
-- ---------------------------------------------------------------------------

create function public.audit_history(p_project_id uuid, p_filters jsonb default '{}', p_cursor text default null, p_limit integer default null)
returns jsonb
language plpgsql
stable
set search_path = ''
set plan_cache_mode = force_custom_plan
as $$
declare
  filters jsonb := audit_internal.filters(p_filters, array['scope', 'status']);
  scopes text[] := audit_internal.text_list(filters, 'scope', array['homepage', 'site']);
  statuses text[] := audit_internal.text_list(filters, 'status', array['queued', 'running', 'succeeded', 'failed']);
  page_size integer := audit_internal.page_limit(p_limit);
  binding text;
  anchor_id uuid;
  anchor public.analysis_runs%rowtype;
  result jsonb;
begin
  if not exists (select 1 from public.projects where id = p_project_id) then
    return jsonb_build_object('status', 'not_found');
  end if;
  binding := audit_internal.binding(array['history', p_project_id::text, array_to_string(scopes, ','), array_to_string(statuses, ',')]);
  anchor_id := audit_internal.uuid_anchor(audit_internal.cursor_anchor(p_cursor, 'history', binding));
  if anchor_id is not null then
    select * into anchor from public.analysis_runs where id = anchor_id and project_id = p_project_id;
    if anchor.id is null then
      perform audit_internal.fail('INVALID_CURSOR', 'the cursor row is no longer in this result');
    end if;
  end if;
  with matched as materialized (
    select run.* from public.analysis_runs as run
    where run.project_id = p_project_id
      and (scopes is null or run.scope = any (scopes)) and (statuses is null or run.status = any (statuses))
  ), page_rows as (
    select matched.*, row_number() over (order by created_at desc, id desc) as position from matched
    where anchor.id is null or (created_at, id) < (anchor.created_at, anchor.id)
    order by created_at desc, id desc limit page_size + 1
  )
  select jsonb_build_object('status', 'ok', 'limit', page_size,
    'total', (select count(*) from matched), 'returned', (select count(*) from page_rows where position <= page_size),
    'has_more', (select count(*) from page_rows) > page_size,
    'next_cursor', case when (select count(*) from page_rows) > page_size then audit_internal.cursor_encode('history', binding,
      (select id::text from page_rows where position = page_size)) end,
    'items', coalesce((select jsonb_agg(jsonb_build_object('id', run.id, 'scope', run.scope, 'status', run.status, 'stage', run.stage,
      'error_code', run.error_code, 'error_message', run.error_message, 'partial', run.partial, 'pages_total', run.pages_total,
      'pages_done', run.pages_done, 'findings_count', run.findings_count, 'created_at', run.created_at, 'started_at', run.started_at,
      'finished_at', run.finished_at, 'requested_by', run.requested_by,
      'summary', case when summary.run_id is null then null else jsonb_build_object('pages_fetched', summary.pages_fetched,
        'pages_failed', summary.pages_failed, 'findings_total', summary.findings_total, 'page_findings', summary.page_findings,
        'site_findings_stored', summary.site_findings_stored, 'site_findings_omitted', summary.site_findings_omitted,
        'limitations_total', summary.limitations_total) end) order by run.position)
      from page_rows as run left join public.analysis_run_summaries as summary on summary.run_id = run.id
      where run.position <= page_size), '[]'::jsonb))
  into result;
  return result;
end;
$$;
