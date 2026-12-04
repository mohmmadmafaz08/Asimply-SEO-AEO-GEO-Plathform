-- M4.7a: bounded, masked projections for the Website Audit dashboard (docs/architecture/m4-7-audit-dashboard-plan.md,
-- approved decisions 1 and 3). Every addition follows ADR 0005: security invoker under RLS, display columns only,
-- explicit grants, bounded output.
--
--   * analysis_pages.hreflang_display: the declared alternates as [{hreflang, href}], href masked like every display URL,
--     language codes kept only when they look like language codes (else ***); at most 200 entries (table check).
--   * analysis_pages.structured_data_types_display: the structured-data type names, kept only when they look like
--     schema.org type names (else ***); at most 50 entries (table check). The raw columns stay unreadable.
--   * audit_run_overview gains pages.by_indexability, pages.by_indexability_reason (allowlisted reasons; any non-2xx
--     status reason grouped as non_2xx_status), pages.by_canonical_kind and pages.in_sitemap. Additive: existing
--     fields are unchanged.
--   * audit_pages items gain indexability_reasons (a readable column); audit_page gains hreflang, structured_data_types
--     and truncated_fields (from content_stats, already readable).
--   * audit_page_inlinks: the pages of the run linking to one page, paginated like audit_link_referrers. It matches
--     links exactly as app_private.calculate_internal_inlinks counts them (internal links to the page's url_hash from
--     another page), so its total equals the page's inlinks_internal once the run is aggregated.

-- ---------------------------------------------------------------------------
-- Masked projections (write-time, like the M4.6.1 display columns)
-- ---------------------------------------------------------------------------

create function audit_internal.mask_hreflang(p_hreflang jsonb)
returns jsonb
language sql
immutable
parallel safe
set search_path = ''
as $$
  select case when jsonb_typeof(p_hreflang) = 'array' then coalesce((
    select jsonb_agg(jsonb_build_object(
        'hreflang', case when alternate ->> 'hreflang' ~ '^([a-z]{2,3}(-[a-z0-9]{1,8}){0,3}|x-default)$' then alternate ->> 'hreflang' else '***' end,
        'href', audit_internal.mask_url(alternate ->> 'href')) order by position)
    from jsonb_array_elements(p_hreflang) with ordinality as item(alternate, position)
    where jsonb_typeof(alternate) = 'object' and position <= 200), '[]'::jsonb) end;
$$;

create function audit_internal.mask_structured_types(p_types text[])
returns text[]
language sql
immutable
parallel safe
set search_path = ''
as $$
  select case when p_types is null then null else array(
    select case when type_name ~ '^[A-Za-z][A-Za-z0-9_-]{0,63}$' then type_name else '***' end
    from unnest(p_types) with ordinality as item(type_name, position)
    where position <= 50 order by position) end;
$$;

revoke all on function audit_internal.mask_hreflang(jsonb), audit_internal.mask_structured_types(text[]) from public, anon, authenticated;
grant execute on function audit_internal.mask_hreflang(jsonb), audit_internal.mask_structured_types(text[]) to service_role;

alter table public.analysis_pages
  add column hreflang_display jsonb generated always as (audit_internal.mask_hreflang(hreflang)) stored,
  add column structured_data_types_display text[] generated always as (audit_internal.mask_structured_types(structured_data_types)) stored;
grant select (hreflang_display, structured_data_types_display) on public.analysis_pages to authenticated;

-- ---------------------------------------------------------------------------
-- Pages: indexability reasons in the list
-- ---------------------------------------------------------------------------

drop function audit_internal.page_rows(uuid);
create function audit_internal.page_rows(p_run_id uuid)
returns table (id uuid, url text, final_url text, http_status integer, fetch_status text, status_class text, title text,
  indexability text, word_count integer, depth smallint, in_sitemap boolean, internal_link_count integer, external_link_count integer,
  fetched_at timestamptz, findings integer, site_findings integer, indexability_reasons text[])
language sql
stable
as $$
  -- Both counts are aggregated once per run and joined (a correlated count per page cost ~30 lookups each).
  select page.id, page.url_display, page.final_url_display, page.http_status,
    coalesce(page.fetch_status, 'fetched'), audit_internal.status_class(page.fetch_status, page.http_status), page.title,
    coalesce(page.indexability, 'not_collected'), page.word_count, page.depth, coalesce(crawl.in_sitemap, false),
    page.internal_link_count, page.external_link_count, page.fetched_at, coalesce(own.n, 0)::integer, coalesce(listed.n, 0)::integer,
    page.indexability_reasons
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
revoke all on function audit_internal.page_rows(uuid) from public, anon;
grant execute on function audit_internal.page_rows(uuid) to authenticated, service_role;

create or replace function public.audit_pages(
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
      'fetch_status', fetch_status, 'title', title, 'indexability', indexability, 'indexability_reasons', to_jsonb(indexability_reasons),
      'word_count', word_count, 'depth', depth,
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

-- ---------------------------------------------------------------------------
-- Page detail: hreflang, structured data types, truncated fields
-- ---------------------------------------------------------------------------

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
      'hreflang', page.hreflang_display, 'structured_data_types', to_jsonb(page.structured_data_types_display),
      'truncated_fields', case when jsonb_typeof(page.content_stats -> 'truncated_fields') = 'array'
        then page.content_stats -> 'truncated_fields' else '[]'::jsonb end,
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
-- Overview: indexability, reasons, canonical kinds, sitemap membership
-- ---------------------------------------------------------------------------

-- Indexability reasons shown by the dashboard; any other value is counted as "other" (never passed through).
create function audit_internal.reason_key(p_reason text)
returns text
language sql
immutable
parallel safe
as $$
  select case
    when p_reason in ('noindex_meta_rendered', 'noindex_meta_source', 'noindex_header', 'canonical_points_elsewhere') then p_reason
    when p_reason ~ '^http_status_[0-9]{3}$' then 'non_2xx_status'
    else 'other' end;
$$;
revoke all on function audit_internal.reason_key(text) from public, anon;
grant execute on function audit_internal.reason_key(text) to authenticated, service_role;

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

-- ---------------------------------------------------------------------------
-- Incoming internal links of one page
-- ---------------------------------------------------------------------------

create function public.audit_page_inlinks(
  p_project_id uuid, p_run_id uuid, p_page_id uuid, p_cursor text default null, p_limit integer default null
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
  select url_hash into target_hash from public.analysis_pages where id = p_page_id and run_id = p_run_id;
  if run_row.id is null or target_hash is null then
    return jsonb_build_object('status', 'not_found');
  end if;
  binding := audit_internal.binding(array['page_inlinks', p_project_id::text, p_run_id::text, p_page_id::text]);
  anchor_id := audit_internal.uuid_anchor(audit_internal.cursor_anchor(p_cursor, 'page_inlinks', binding));
  -- As app_private.calculate_internal_inlinks counts: internal links to the page's url_hash from another page.
  with matched as materialized (
    select page.id, page.url_display as url, page.http_status, page.title, sum(link.occurrences)::integer as occurrences
    from public.analysis_page_links as link join public.analysis_pages as page on page.id = link.page_id
    where link.run_id = p_run_id and link.to_url_hash = target_hash and link.is_internal and link.page_id <> p_page_id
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
    'next_cursor', case when (select count(*) from page_rows) > page_size then audit_internal.cursor_encode('page_inlinks', binding,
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
revoke all on function public.audit_page_inlinks(uuid, uuid, uuid, text, integer) from public, anon;
grant execute on function public.audit_page_inlinks(uuid, uuid, uuid, text, integer) to authenticated, service_role;
