-- M5 (part 3): SEO Intelligence read functions. Security invoker under RLS (an unknown project, another project's
-- row and another tenant's project all answer {status: "not_found"}), display columns only (a reference to a raw
-- column fails with 42501), bounded keyset pages with exact totals, cursors bound to every input (audit_internal).
--
-- Metric rules: clicks and impressions are sums; CTR = clicks / impressions; average position = impression-weighted
-- mean (seo_internal.dimension_agg / totals). Values for ranges that were never fetched are null, never 0.

create function seo_internal.project_ok(p_project_id uuid)
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (select 1 from public.projects where id = p_project_id);
$$;

-- The latest successful analysis run of the project (the audit side of every join).
create function seo_internal.latest_run(p_project_id uuid)
returns uuid
language sql
stable
set search_path = ''
as $$
  select run.id from public.analysis_runs as run
  where run.project_id = p_project_id and run.status = 'succeeded'
  order by run.finished_at desc nulls last, run.created_at desc limit 1;
$$;

create function seo_internal.metrics(p_clicks bigint, p_impressions bigint, p_position numeric)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select jsonb_build_object('clicks', p_clicks, 'impressions', p_impressions,
    'ctr', case when p_impressions > 0 then round(p_clicks::numeric / p_impressions, 6) end, 'position', p_position);
$$;

-- Keyset page over prepared rows: rows (k1 numeric, k2 text, anchor text, item jsonb) sorted by (k1, k2, anchor).
create function seo_internal.page_of(p_rows jsonb, p_anchor text, p_limit integer, p_type text, p_binding text)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  anchor_k1 numeric;
  anchor_k2 text;
  result jsonb;
begin
  if p_anchor is not null then
    select (row ->> 'k1')::numeric, row ->> 'k2' into anchor_k1, anchor_k2
    from jsonb_array_elements(p_rows) as row where row ->> 'a' = p_anchor;
    if not found then
      perform audit_internal.fail('INVALID_CURSOR', 'the cursor row is no longer in this result');
    end if;
  end if;
  with ordered as (
    select row, row_number() over (order by (row ->> 'k1')::numeric, row ->> 'k2', row ->> 'a') as position
    from jsonb_array_elements(p_rows) as row
    where p_anchor is null or ((row ->> 'k1')::numeric, row ->> 'k2', row ->> 'a') > (anchor_k1, anchor_k2, p_anchor)
  )
  select jsonb_build_object('limit', p_limit, 'total', jsonb_array_length(p_rows),
    'returned', (select count(*) from ordered where position <= p_limit),
    'has_more', (select count(*) from ordered) > p_limit,
    'next_cursor', case when (select count(*) from ordered) > p_limit then audit_internal.cursor_encode(p_type, p_binding,
      (select row ->> 'a' from ordered where position = p_limit)) end,
    'items', coalesce((select jsonb_agg(row -> 'item' order by position) from ordered where position <= p_limit), '[]'::jsonb))
  into result;
  return result;
end;
$$;

revoke all on function seo_internal.project_ok(uuid), seo_internal.latest_run(uuid), seo_internal.metrics(bigint, bigint, numeric),
  seo_internal.page_of(jsonb, text, integer, text, text) from public, anon;
grant execute on function seo_internal.project_ok(uuid), seo_internal.latest_run(uuid), seo_internal.metrics(bigint, bigint, numeric),
  seo_internal.page_of(jsonb, text, integer, text, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Status
-- ---------------------------------------------------------------------------

create function public.seo_status(p_project_id uuid)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  latest uuid;
begin
  if not seo_internal.project_ok(p_project_id) then
    return jsonb_build_object('status', 'not_found');
  end if;
  latest := seo_internal.latest_run(p_project_id);
  return jsonb_build_object('status', 'ok',
    'connection', (select jsonb_build_object('status', c.status, 'property_url', c.property_url, 'property_type', c.property_type,
        'permission_level', c.permission_level, 'connected_at', c.connected_at, 'property_selected_at', c.property_selected_at,
        'last_sync_at', c.last_sync_at, 'last_error_code', c.last_error_code, 'last_error_at', c.last_error_at,
        'disconnected_at', c.disconnected_at)
      from public.gsc_connections as c where c.project_id = p_project_id),
    'sync', (select jsonb_build_object('id', r.id, 'status', r.status, 'trigger', r.trigger, 'range_start', r.range_start,
        'range_end', r.range_end, 'rows_written', r.rows_written, 'requests_made', r.requests_made, 'error_code', r.error_code,
        'error_message', r.error_message, 'created_at', r.created_at, 'finished_at', r.finished_at)
      from public.gsc_sync_runs as r where r.project_id = p_project_id order by r.created_at desc limit 1),
    'data', coalesce((select jsonb_agg(jsonb_build_object('search_type', d.search_type, 'first_date', d.first_date,
        'last_date', d.last_date, 'days_fetched', d.days) order by d.search_type)
      from (select day.search_type, min(day.date) as first_date, max(day.date) as last_date, count(*)::integer as days
            from public.gsc_fetched_days as day where day.project_id = p_project_id and day.dimension_set = 'date'
            group by day.search_type) as d), '[]'::jsonb),
    'insights', (select jsonb_build_object('generated_at', s.generated_at, 'engine_version', s.engine_version,
        'classifier_version', s.classifier_version, 'extractor_version', s.extractor_version, 'audit_run_id', s.audit_run_id,
        'search_console_included', s.search_console_included, 'period_start', s.period_start, 'period_end', s.period_end,
        'compare_start', s.compare_start, 'compare_end', s.compare_end, 'recommendations_open', s.recommendations_open,
        'candidates', s.candidates)
      from public.seo_insight_state as s where s.project_id = p_project_id),
    'audit', (select jsonb_build_object('run_id', run.id, 'scope', run.scope, 'finished_at', run.finished_at,
        'pages', (select count(*) from public.analysis_pages as page where page.run_id = run.id))
      from public.analysis_runs as run where run.id = latest));
end;
$$;

-- ---------------------------------------------------------------------------
-- Performance: totals, comparison and daily series
-- ---------------------------------------------------------------------------

create function public.seo_performance(p_project_id uuid, p_search_type text, p_start date, p_end date,
  p_compare_start date default null, p_compare_end date default null)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
begin
  perform seo_internal.check_search_type(p_search_type);
  perform seo_internal.check_ranges(p_start, p_end, p_compare_start, p_compare_end);
  if not seo_internal.project_ok(p_project_id) then
    return jsonb_build_object('status', 'not_found');
  end if;
  -- Series: one entry per day of the range (offset 0 = first day); a day that was not fetched has fetched=false and
  -- null metrics; a fetched day without a row has zeros (Google reported no clicks or impressions).
  return jsonb_build_object('status', 'ok', 'search_type', p_search_type,
    'current', seo_internal.totals(p_project_id, p_search_type, p_start, p_end),
    'previous', case when p_compare_start is not null then seo_internal.totals(p_project_id, p_search_type, p_compare_start, p_compare_end) end,
    'series', (select jsonb_agg(jsonb_build_object('offset', d.offset_days, 'date', d.day,
        'fetched', fetched.date is not null,
        'clicks', case when fetched.date is not null then coalesce(total.clicks, 0) end,
        'impressions', case when fetched.date is not null then coalesce(total.impressions, 0) end,
        'position', total.position,
        'previous_date', case when p_compare_start is not null then p_compare_start + d.offset_days end,
        'previous_fetched', case when p_compare_start is not null then prev_fetched.date is not null end,
        'previous_clicks', case when prev_fetched.date is not null then coalesce(prev.clicks, 0) end,
        'previous_impressions', case when prev_fetched.date is not null then coalesce(prev.impressions, 0) end,
        'previous_position', prev.position) order by d.offset_days)
      from (select g::date as day, (g::date - p_start) as offset_days from generate_series(p_start, p_end, interval '1 day') as g) as d
      left join public.gsc_fetched_days as fetched on fetched.project_id = p_project_id and fetched.search_type = p_search_type
        and fetched.dimension_set = 'date' and fetched.date = d.day
      left join public.gsc_daily_totals as total on total.project_id = p_project_id and total.search_type = p_search_type
        and total.date = d.day
      left join public.gsc_fetched_days as prev_fetched on p_compare_start is not null and prev_fetched.project_id = p_project_id
        and prev_fetched.search_type = p_search_type and prev_fetched.dimension_set = 'date'
        and prev_fetched.date = p_compare_start + d.offset_days
      left join public.gsc_daily_totals as prev on p_compare_start is not null and prev.project_id = p_project_id
        and prev.search_type = p_search_type and prev.date = p_compare_start + d.offset_days));
end;
$$;

-- ---------------------------------------------------------------------------
-- Rows by dimension (query, page, country, device) with comparison
-- ---------------------------------------------------------------------------

create function public.seo_rows(p_project_id uuid, p_search_type text, p_dimension text, p_start date, p_end date,
  p_compare_start date default null, p_compare_end date default null, p_filters jsonb default '{}', p_sort text default 'clicks',
  p_cursor text default null, p_limit integer default null)
returns jsonb
language plpgsql
stable
set search_path = ''
set plan_cache_mode = force_custom_plan
as $$
declare
  filters jsonb := audit_internal.filters(p_filters, array['q', 'intent', 'saved']);
  pattern text := audit_internal.search_pattern(filters);
  intents text[] := audit_internal.text_list(filters, 'intent',
    array['informational', 'navigational', 'commercial', 'transactional', 'mixed', 'unknown']);
  saved boolean := audit_internal.flag(filters, 'saved');
  page_size integer := audit_internal.page_limit(p_limit);
  sort text := coalesce(p_sort, 'clicks');
  latest uuid;
  binding text;
  anchor text;
  rows_json jsonb;
  prev_fetched boolean;
begin
  perform seo_internal.check_search_type(p_search_type);
  perform seo_internal.check_ranges(p_start, p_end, p_compare_start, p_compare_end);
  if p_dimension is null or p_dimension not in ('query', 'page', 'country', 'device') then
    perform audit_internal.fail('INVALID_FILTER', 'dimension must be query, page, country or device');
  end if;
  if sort not in ('clicks', 'impressions', 'ctr', 'position', 'clicks_change', 'impressions_change', 'key') then
    perform audit_internal.fail('INVALID_SORT', 'unknown sort');
  end if;
  if (intents is not null or saved is not null) and p_dimension <> 'query' then
    perform audit_internal.fail('INVALID_FILTER', 'intent and saved filters apply to queries only');
  end if;
  if not seo_internal.project_ok(p_project_id) then
    return jsonb_build_object('status', 'not_found');
  end if;
  latest := seo_internal.latest_run(p_project_id);
  -- A comparison period that was never fetched is unavailable: previous values are then null, never 0.
  prev_fetched := p_compare_start is not null
    and (seo_internal.coverage(p_project_id, p_search_type, p_dimension, p_compare_start, p_compare_end) ->> 'days_fetched')::integer > 0;
  binding := audit_internal.binding(array['seo_rows', p_project_id::text, p_search_type, p_dimension, p_start::text, p_end::text,
    p_compare_start::text, p_compare_end::text, pattern, array_to_string(intents, ','), saved::text, sort]);
  anchor := audit_internal.cursor_anchor(p_cursor, 'seo_rows', binding);
  if anchor is not null and anchor !~ '^[0-9a-f]{64}$' then
    perform audit_internal.fail('INVALID_CURSOR', 'malformed cursor');
  end if;

  with cur as (
    select * from seo_internal.dimension_agg(p_project_id, p_search_type, p_dimension, p_start, p_end)
  ), prev as (
    select * from seo_internal.dimension_agg(p_project_id, p_search_type, p_dimension, p_compare_start, p_compare_end)
    where p_compare_start is not null
  ), joined as (
    select cur.*, prev.clicks as p_clicks, prev.impressions as p_impressions, prev.avg_position as p_position,
      intent.intent, intent.signals, saved_row.id as saved_id, saved_row.tags as saved_tags,
      audit_page.id as audit_page_id, audit_page.title as audit_title
    from cur
    left join prev on prev.key_hash = cur.key_hash
    left join public.seo_keyword_intents as intent on p_dimension = 'query' and intent.project_id = p_project_id
      and intent.keyword_hash = cur.key_hash
    left join public.seo_saved_keywords as saved_row on p_dimension = 'query' and saved_row.project_id = p_project_id
      and saved_row.keyword_hash = cur.key_hash
    left join lateral (select page.id, page.title from public.analysis_pages as page
      where p_dimension = 'page' and latest is not null and page.run_id = latest and page.url_key_hash = cur.page_key_hash
      limit 1) as audit_page on true
    where (pattern is null or cur.key_display ilike pattern)
      and (intents is null or coalesce(intent.intent, 'unknown') = any (intents))
      and (saved is null or (saved_row.id is not null) = saved)
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'k1', case sort
        when 'clicks' then -clicks when 'impressions' then -impressions
        when 'ctr' then -coalesce(case when impressions > 0 then clicks::numeric / impressions end, -1)
        when 'position' then coalesce(avg_position, 1000000)
        when 'clicks_change' then -(clicks - coalesce(p_clicks, 0))
        when 'impressions_change' then -(impressions - coalesce(p_impressions, 0))
        else 0 end,
      'k2', key_display, 'a', encode(key_hash, 'hex'),
      'item', jsonb_build_object('key', key_display, 'key_hash', encode(key_hash, 'hex'), 'days', days,
        'current', seo_internal.metrics(clicks, impressions, avg_position),
        'previous', case when prev_fetched then
          case when p_clicks is null then jsonb_build_object('clicks', 0, 'impressions', 0, 'ctr', null, 'position', null, 'observed', false)
               else seo_internal.metrics(p_clicks, p_impressions, p_position) || jsonb_build_object('observed', true) end end,
        'intent', case when p_dimension = 'query' then coalesce(intent, 'unknown') end,
        'intent_signals', case when p_dimension = 'query' then coalesce(signals, '[]'::jsonb) end,
        'saved', case when p_dimension = 'query' then case when saved_id is null then null
          else jsonb_build_object('id', saved_id, 'tags', to_jsonb(saved_tags)) end end,
        'page_key', case when p_dimension = 'page' then encode(coalesce(page_key_hash, key_hash), 'hex') end,
        'audit_page', case when audit_page_id is not null then jsonb_build_object('id', audit_page_id, 'title', audit_title) end))),
    '[]'::jsonb)
  into rows_json from joined;

  return jsonb_build_object('status', 'ok', 'dimension', p_dimension,
    'coverage', seo_internal.coverage(p_project_id, p_search_type, p_dimension, p_start, p_end),
    'previous_coverage', case when p_compare_start is not null
      then seo_internal.coverage(p_project_id, p_search_type, p_dimension, p_compare_start, p_compare_end) end,
    'property', seo_internal.totals(p_project_id, p_search_type, p_start, p_end))
    || seo_internal.page_of(rows_json, anchor, page_size, 'seo_rows', binding);
end;
$$;

-- ---------------------------------------------------------------------------
-- One query: totals, series, landing pages, intent
-- ---------------------------------------------------------------------------

create function public.seo_query(p_project_id uuid, p_search_type text, p_query_hash text, p_start date, p_end date,
  p_compare_start date default null, p_compare_end date default null)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  query_hash bytea;
  query_text text;
  latest uuid;
begin
  perform seo_internal.check_search_type(p_search_type);
  perform seo_internal.check_ranges(p_start, p_end, p_compare_start, p_compare_end);
  if p_query_hash is null or p_query_hash !~ '^[0-9a-f]{64}$' then
    perform audit_internal.fail('INVALID_FILTER', 'query must be a digest');
  end if;
  query_hash := decode(p_query_hash, 'hex');
  select row.key_display into query_text from public.gsc_dimension_daily as row
  where row.project_id = p_project_id and row.dimension = 'query' and row.key_hash = query_hash limit 1;
  if query_text is null then
    return jsonb_build_object('status', 'not_found');
  end if;
  latest := seo_internal.latest_run(p_project_id);
  return jsonb_build_object('status', 'ok', 'query', query_text, 'key_hash', p_query_hash,
    'current', (select seo_internal.metrics(a.clicks, a.impressions, a.avg_position) from seo_internal.dimension_agg(p_project_id, p_search_type,
      'query', p_start, p_end) as a where a.key_hash = query_hash),
    'previous', case when p_compare_start is not null then (select seo_internal.metrics(a.clicks, a.impressions, a.avg_position)
      from seo_internal.dimension_agg(p_project_id, p_search_type, 'query', p_compare_start, p_compare_end) as a where a.key_hash = query_hash) end,
    'series', coalesce((select jsonb_agg(jsonb_build_object('date', row.date, 'clicks', row.clicks, 'impressions', row.impressions,
        'position', row.position) order by row.date)
      from public.gsc_dimension_daily as row where row.project_id = p_project_id and row.search_type = p_search_type
        and row.dimension = 'query' and row.key_hash = query_hash and row.date between p_start and p_end), '[]'::jsonb),
    'coverage', seo_internal.coverage(p_project_id, p_search_type, 'query', p_start, p_end),
    'pages_coverage', seo_internal.coverage(p_project_id, p_search_type, 'query_page', p_start, p_end),
    'pages', coalesce((select jsonb_agg(jsonb_build_object('url', a.key2_display, 'page_key', encode(coalesce(a.page_key_hash, a.key2_hash), 'hex'),
        'current', seo_internal.metrics(a.clicks, a.impressions, a.avg_position),
        'audit_page', (select jsonb_build_object('id', page.id, 'title', page.title) from public.analysis_pages as page
          where latest is not null and page.run_id = latest and page.url_key_hash = a.page_key_hash limit 1))
        order by a.impressions desc, a.key2_display)
      from seo_internal.dimension_agg(p_project_id, p_search_type, 'query_page', p_start, p_end) as a where a.key_hash = query_hash), '[]'::jsonb),
    'intent', (select jsonb_build_object('intent', i.intent, 'signals', i.signals, 'classifier_version', i.classifier_version,
        'classified_at', i.classified_at) from public.seo_keyword_intents as i where i.project_id = p_project_id and i.keyword_hash = query_hash),
    'saved', (select jsonb_build_object('id', s.id, 'tags', to_jsonb(s.tags)) from public.seo_saved_keywords as s
      where s.project_id = p_project_id and s.keyword_hash = query_hash),
    'recommendations', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'type', r.type, 'priority', r.priority, 'title', r.title)
        order by r.priority, r.title)
      from public.seo_recommendations as r where r.project_id = p_project_id and r.status = 'open'
        and r.subject_query is not null and sha256(convert_to(r.subject_query, 'UTF8')) = query_hash), '[]'::jsonb));
end;
$$;

-- ---------------------------------------------------------------------------
-- Pages: Search Console pages and audited pages, matched conservatively
-- ---------------------------------------------------------------------------

-- Page key: the page_key_hash of a Search Console URL (its crawler normalization) or the audited page's url_key_hash;
-- a Search Console URL that could not be normalized keeps its own key_hash and never matches an audited page.
create function seo_internal.page_union(p_project_id uuid, p_search_type text, p_start date, p_end date,
  p_compare_start date, p_compare_end date)
returns table (page_key bytea, url text, source text, clicks bigint, impressions bigint, avg_position numeric, p_clicks bigint,
  p_impressions bigint, p_position numeric, audit_page_id uuid, title text, http_status integer, indexability text,
  findings integer, opportunities integer)
language sql
stable
set search_path = ''
as $$
  with latest as (select seo_internal.latest_run(p_project_id) as id),
  cur as (
    select coalesce(a.page_key_hash, a.key_hash) as page_key, min(a.key_display) as url, sum(a.clicks)::bigint as clicks,
      sum(a.impressions)::bigint as impressions,
      round(sum(a.avg_position * a.impressions) filter (where a.avg_position is not null and a.impressions > 0)
        / nullif(sum(a.impressions) filter (where a.avg_position is not null and a.impressions > 0), 0), 2) as avg_position
    from seo_internal.dimension_agg(p_project_id, p_search_type, 'page', p_start, p_end) as a
    group by coalesce(a.page_key_hash, a.key_hash)
  ), prev as (
    select coalesce(a.page_key_hash, a.key_hash) as page_key, sum(a.clicks)::bigint as clicks, sum(a.impressions)::bigint as impressions,
      round(sum(a.avg_position * a.impressions) filter (where a.avg_position is not null and a.impressions > 0)
        / nullif(sum(a.impressions) filter (where a.avg_position is not null and a.impressions > 0), 0), 2) as avg_position
    from seo_internal.dimension_agg(p_project_id, p_search_type, 'page', p_compare_start, p_compare_end) as a
    where p_compare_start is not null
    group by coalesce(a.page_key_hash, a.key_hash)
  ), audited as (
    select page.url_key_hash as page_key, page.id, page.url_display, page.title, page.http_status, page.indexability,
      (select count(*)::integer from public.analysis_findings as finding where finding.run_id = page.run_id
         and finding.page_id = page.id and finding.attribution = 'website') as findings
    from public.analysis_pages as page, latest where page.run_id = latest.id and page.url_key_hash is not null
  ), opportunities as (
    select r.subject_page_key_hash as page_key, count(*)::integer as n from public.seo_recommendations as r
    where r.project_id = p_project_id and r.status = 'open' and r.subject_page_key_hash is not null group by r.subject_page_key_hash
  )
  select coalesce(cur.page_key, audited.page_key), coalesce(audited.url_display, cur.url),
    case when cur.page_key is not null and audited.page_key is not null then 'both'
         when cur.page_key is not null then 'search_console' else 'audit' end,
    cur.clicks, cur.impressions, cur.avg_position, prev.clicks, prev.impressions, prev.avg_position,
    audited.id, audited.title, audited.http_status, audited.indexability, audited.findings, coalesce(opportunities.n, 0)
  from cur
  full join audited on audited.page_key = cur.page_key
  left join prev on prev.page_key = coalesce(cur.page_key, audited.page_key)
  left join opportunities on opportunities.page_key = coalesce(cur.page_key, audited.page_key);
$$;
revoke all on function seo_internal.page_union(uuid, text, date, date, date, date) from public, anon;
grant execute on function seo_internal.page_union(uuid, text, date, date, date, date) to authenticated, service_role;

create function public.seo_pages(p_project_id uuid, p_search_type text, p_start date, p_end date,
  p_compare_start date default null, p_compare_end date default null, p_filters jsonb default '{}', p_sort text default 'clicks',
  p_cursor text default null, p_limit integer default null)
returns jsonb
language plpgsql
stable
set search_path = ''
set plan_cache_mode = force_custom_plan
as $$
declare
  filters jsonb := audit_internal.filters(p_filters, array['q', 'source', 'issues', 'opportunities', 'declining']);
  pattern text := audit_internal.search_pattern(filters);
  source_filter text := audit_internal.one_of(filters, 'source', array['both', 'search_console', 'audit']);
  issues_filter boolean := audit_internal.flag(filters, 'issues');
  opportunities_filter boolean := audit_internal.flag(filters, 'opportunities');
  declining_filter boolean := audit_internal.flag(filters, 'declining');
  page_size integer := audit_internal.page_limit(p_limit);
  sort text := coalesce(p_sort, 'clicks');
  binding text;
  anchor text;
  rows_json jsonb;
  counts jsonb;
  prev_fetched boolean;
begin
  perform seo_internal.check_search_type(p_search_type);
  perform seo_internal.check_ranges(p_start, p_end, p_compare_start, p_compare_end);
  if sort not in ('clicks', 'impressions', 'position', 'clicks_change', 'findings', 'url') then
    perform audit_internal.fail('INVALID_SORT', 'unknown sort');
  end if;
  if declining_filter is not null and p_compare_start is null then
    perform audit_internal.fail('INVALID_FILTER', 'declining needs a comparison range');
  end if;
  if not seo_internal.project_ok(p_project_id) then
    return jsonb_build_object('status', 'not_found');
  end if;
  prev_fetched := p_compare_start is not null
    and (seo_internal.coverage(p_project_id, p_search_type, 'page', p_compare_start, p_compare_end) ->> 'days_fetched')::integer > 0;
  binding := audit_internal.binding(array['seo_pages', p_project_id::text, p_search_type, p_start::text, p_end::text,
    p_compare_start::text, p_compare_end::text, pattern, source_filter, issues_filter::text, opportunities_filter::text, declining_filter::text, sort]);
  anchor := audit_internal.cursor_anchor(p_cursor, 'seo_pages', binding);
  if anchor is not null and anchor !~ '^[0-9a-f]{64}$' then
    perform audit_internal.fail('INVALID_CURSOR', 'malformed cursor');
  end if;

  with all_pages as materialized (
    select * from seo_internal.page_union(p_project_id, p_search_type, p_start, p_end, p_compare_start, p_compare_end)
  ), searched as (
    select * from all_pages where pattern is null or url ilike pattern or title ilike pattern
  ), matched as (
    select * from searched
    where (source_filter is null or source = source_filter)
      and (issues_filter is null or (coalesce(findings, 0) > 0) = issues_filter)
      and (opportunities_filter is null or (opportunities > 0) = opportunities_filter)
      and (declining_filter is null or (coalesce(p_clicks, 0) > coalesce(clicks, 0)) = declining_filter)
  )
  select
    (select jsonb_build_object('both', count(*) filter (where source = 'both'),
      'search_console', count(*) filter (where source = 'search_console'), 'audit', count(*) filter (where source = 'audit'))
     from searched),
    coalesce((select jsonb_agg(jsonb_build_object(
      'k1', case sort when 'clicks' then -coalesce(clicks, -1) when 'impressions' then -coalesce(impressions, -1)
        when 'position' then coalesce(avg_position, 1000000) when 'clicks_change' then -(coalesce(clicks, 0) - coalesce(p_clicks, 0))
        when 'findings' then -coalesce(findings, -1) else 0 end,
      'k2', url, 'a', encode(page_key, 'hex'),
      'item', jsonb_build_object('page_key', encode(page_key, 'hex'), 'url', url, 'source', source,
        'current', case when source <> 'audit' then seo_internal.metrics(clicks, impressions, avg_position) end,
        'previous', case when prev_fetched and source <> 'audit' then
          case when p_clicks is null then jsonb_build_object('clicks', 0, 'impressions', 0, 'ctr', null, 'position', null, 'observed', false)
               else seo_internal.metrics(p_clicks, p_impressions, p_position) || jsonb_build_object('observed', true) end end,
        'audit', case when audit_page_id is not null then jsonb_build_object('page_id', audit_page_id, 'title', title,
          'http_status', http_status, 'indexability', indexability, 'findings', findings) end,
        'opportunities', opportunities))) from matched), '[]'::jsonb)
  into counts, rows_json;

  return jsonb_build_object('status', 'ok', 'by_source', counts, 'audit_run_id', seo_internal.latest_run(p_project_id),
    'coverage', seo_internal.coverage(p_project_id, p_search_type, 'page', p_start, p_end))
    || seo_internal.page_of(rows_json, anchor, page_size, 'seo_pages', binding);
end;
$$;

create function public.seo_page(p_project_id uuid, p_search_type text, p_page_key text, p_start date, p_end date,
  p_compare_start date default null, p_compare_end date default null)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  target_key bytea;
  latest uuid;
  row_found record;
begin
  perform seo_internal.check_search_type(p_search_type);
  perform seo_internal.check_ranges(p_start, p_end, p_compare_start, p_compare_end);
  if p_page_key is null or p_page_key !~ '^[0-9a-f]{64}$' then
    perform audit_internal.fail('INVALID_FILTER', 'page must be a digest');
  end if;
  target_key := decode(p_page_key, 'hex');
  latest := seo_internal.latest_run(p_project_id);
  select * into row_found from seo_internal.page_union(p_project_id, p_search_type, p_start, p_end, p_compare_start, p_compare_end) as u
  where u.page_key = target_key;
  if row_found.page_key is null then
    -- Observed only outside the range: still a known page of this project.
    if not exists (select 1 from public.gsc_dimension_daily as row where row.project_id = p_project_id and row.dimension = 'page'
                   and coalesce(row.page_key_hash, row.key_hash) = target_key) then
      return jsonb_build_object('status', 'not_found');
    end if;
  end if;
  return jsonb_build_object('status', 'ok', 'page_key', p_page_key,
    'url', coalesce(row_found.url, (select row.key_display from public.gsc_dimension_daily as row where row.project_id = p_project_id
      and row.dimension = 'page' and coalesce(row.page_key_hash, row.key_hash) = target_key limit 1)),
    'source', coalesce(row_found.source, 'search_console'),
    'current', case when row_found.clicks is not null then seo_internal.metrics(row_found.clicks, row_found.impressions, row_found.avg_position) end,
    'previous', case when p_compare_start is not null and row_found.p_clicks is not null
      then seo_internal.metrics(row_found.p_clicks, row_found.p_impressions, row_found.p_position) end,
    'coverage', seo_internal.coverage(p_project_id, p_search_type, 'page', p_start, p_end),
    'series', coalesce((select jsonb_agg(jsonb_build_object('date', s.date, 'clicks', s.clicks, 'impressions', s.impressions,
        'position', s.position) order by s.date)
      from (select row.date, sum(row.clicks)::bigint as clicks, sum(row.impressions)::bigint as impressions,
              round(sum(row.position * row.impressions) filter (where row.position is not null and row.impressions > 0)
                / nullif(sum(row.impressions) filter (where row.position is not null and row.impressions > 0), 0), 2) as position
            from public.gsc_dimension_daily as row where row.project_id = p_project_id and row.search_type = p_search_type
              and row.dimension = 'page' and coalesce(row.page_key_hash, row.key_hash) = target_key and row.date between p_start and p_end
            group by row.date) as s), '[]'::jsonb),
    'queries', coalesce((select jsonb_agg(jsonb_build_object('query', q.key_display, 'key_hash', encode(q.key_hash, 'hex'),
        'current', seo_internal.metrics(q.clicks, q.impressions, q.avg_position)) order by q.impressions desc, q.key_display)
      from (select * from seo_internal.dimension_agg(p_project_id, p_search_type, 'query_page', p_start, p_end) as a
            where coalesce(a.page_key_hash, a.key2_hash) = target_key order by a.impressions desc, a.key_display limit 50) as q), '[]'::jsonb),
    'audit', (select jsonb_build_object('run_id', page.run_id, 'page_id', page.id, 'url', page.url_display, 'title', page.title,
        'meta_description', page.meta_description, 'http_status', page.http_status, 'fetch_status', coalesce(page.fetch_status, 'fetched'),
        'indexability', page.indexability, 'indexability_reasons', to_jsonb(page.indexability_reasons), 'canonical_kind', page.canonical_kind,
        'h1_count', page.h1_count, 'word_count', page.word_count, 'depth', page.depth,
        'headings', page.headings,
        'findings', coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'rule_id', f.rule_id, 'title', f.title,
            'severity', f.severity, 'category', f.category) order by f.severity_rank, f.title)
          from (select finding.id, finding.rule_id, finding.title, finding.severity, finding.category, finding.severity_rank
                from public.analysis_findings as finding where finding.run_id = page.run_id and finding.page_id = page.id
                and finding.attribution = 'website' order by finding.severity_rank, finding.title limit 30) as f), '[]'::jsonb),
        'candidates', coalesce((select jsonb_agg(jsonb_build_object('phrase', c.phrase, 'relevance', c.relevance) order by c.page_count desc, c.phrase)
          from (select * from public.seo_content_candidates as candidate where candidate.project_id = p_project_id
                and page.id = any (candidate.page_ids) order by candidate.page_count desc, candidate.phrase limit 20) as c), '[]'::jsonb))
      from public.analysis_pages as page where latest is not null and page.run_id = latest and page.url_key_hash = target_key limit 1),
    'recommendations', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'type', r.type, 'priority', r.priority, 'title', r.title)
        order by r.priority, r.title)
      from public.seo_recommendations as r where r.project_id = p_project_id and r.status = 'open'
        and r.subject_page_key_hash = target_key), '[]'::jsonb));
end;
$$;

-- ---------------------------------------------------------------------------
-- Content keyword candidates and saved keywords
-- ---------------------------------------------------------------------------

create function public.seo_candidates(p_project_id uuid, p_filters jsonb default '{}', p_sort text default 'pages',
  p_cursor text default null, p_limit integer default null)
returns jsonb
language plpgsql
stable
set search_path = ''
set plan_cache_mode = force_custom_plan
as $$
declare
  filters jsonb := audit_internal.filters(p_filters, array['q', 'relevance', 'intent']);
  pattern text := audit_internal.search_pattern(filters);
  relevances text[] := audit_internal.text_list(filters, 'relevance', array['business_match', 'repeated_theme', 'single_page']);
  intents text[] := audit_internal.text_list(filters, 'intent',
    array['informational', 'navigational', 'commercial', 'transactional', 'mixed', 'unknown']);
  page_size integer := audit_internal.page_limit(p_limit);
  sort text := coalesce(p_sort, 'pages');
  binding text;
  anchor text;
  rows_json jsonb;
begin
  if sort not in ('pages', 'phrase') then
    perform audit_internal.fail('INVALID_SORT', 'sort must be pages or phrase');
  end if;
  if not seo_internal.project_ok(p_project_id) then
    return jsonb_build_object('status', 'not_found');
  end if;
  binding := audit_internal.binding(array['seo_candidates', p_project_id::text, pattern, array_to_string(relevances, ','),
    array_to_string(intents, ','), sort]);
  anchor := audit_internal.cursor_anchor(p_cursor, 'seo_candidates', binding);
  if anchor is not null and anchor !~ '^[0-9a-f]{64}$' then
    perform audit_internal.fail('INVALID_CURSOR', 'malformed cursor');
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
      'k1', case when sort = 'pages' then -c.page_count else 0 end, 'k2', c.phrase, 'a', encode(c.phrase_hash, 'hex'),
      'item', jsonb_build_object('phrase', c.phrase, 'phrase_hash', encode(c.phrase_hash, 'hex'), 'page_count', c.page_count,
        'occurrences', c.occurrences, 'business_terms', to_jsonb(c.business_terms), 'relevance', c.relevance,
        'run_id', c.run_id, 'extractor_version', c.extractor_version,
        'intent', coalesce(i.intent, 'unknown'), 'intent_signals', coalesce(i.signals, '[]'::jsonb),
        'observed_in_search_console', exists (select 1 from public.gsc_dimension_daily as row where row.project_id = p_project_id
          and row.dimension = 'query' and row.key_hash = c.phrase_hash),
        'saved', (select jsonb_build_object('id', s.id, 'tags', to_jsonb(s.tags)) from public.seo_saved_keywords as s
          where s.project_id = p_project_id and s.keyword_hash = c.phrase_hash)))), '[]'::jsonb)
  into rows_json
  from public.seo_content_candidates as c
  left join public.seo_keyword_intents as i on i.project_id = p_project_id and i.keyword_hash = c.phrase_hash
  where c.project_id = p_project_id and (pattern is null or c.phrase ilike pattern)
    and (relevances is null or c.relevance = any (relevances))
    and (intents is null or coalesce(i.intent, 'unknown') = any (intents));
  return jsonb_build_object('status', 'ok') || seo_internal.page_of(rows_json, anchor, page_size, 'seo_candidates', binding);
end;
$$;

create function public.seo_saved_keywords_list(p_project_id uuid, p_search_type text, p_start date, p_end date,
  p_compare_start date default null, p_compare_end date default null, p_filters jsonb default '{}',
  p_cursor text default null, p_limit integer default null)
returns jsonb
language plpgsql
stable
set search_path = ''
set plan_cache_mode = force_custom_plan
as $$
declare
  filters jsonb := audit_internal.filters(p_filters, array['q', 'tag', 'source']);
  pattern text := audit_internal.search_pattern(filters);
  tag_filter text[] := audit_internal.text_list(filters, 'tag', null, '^[a-z0-9][a-z0-9 _-]{0,29}$');
  source_filter text[] := audit_internal.text_list(filters, 'source', array['search_console', 'content', 'manual']);
  page_size integer := audit_internal.page_limit(p_limit);
  binding text;
  anchor text;
  rows_json jsonb;
begin
  perform seo_internal.check_search_type(p_search_type);
  perform seo_internal.check_ranges(p_start, p_end, p_compare_start, p_compare_end);
  if not seo_internal.project_ok(p_project_id) then
    return jsonb_build_object('status', 'not_found');
  end if;
  binding := audit_internal.binding(array['seo_saved', p_project_id::text, p_search_type, p_start::text, p_end::text,
    p_compare_start::text, p_compare_end::text, pattern, array_to_string(tag_filter, ','), array_to_string(source_filter, ',')]);
  anchor := audit_internal.cursor_anchor(p_cursor, 'seo_saved', binding);
  if anchor is not null and anchor !~ '^[0-9a-f]{64}$' then
    perform audit_internal.fail('INVALID_CURSOR', 'malformed cursor');
  end if;
  with cur as (
    select * from seo_internal.dimension_agg(p_project_id, p_search_type, 'query', p_start, p_end)
  ), prev as (
    select * from seo_internal.dimension_agg(p_project_id, p_search_type, 'query', p_compare_start, p_compare_end)
    where p_compare_start is not null
  )
  select coalesce(jsonb_agg(jsonb_build_object('k1', 0, 'k2', s.keyword, 'a', encode(s.keyword_hash, 'hex'),
      'item', jsonb_build_object('id', s.id, 'keyword', s.keyword, 'key_hash', encode(s.keyword_hash, 'hex'), 'source', s.source,
        'tags', to_jsonb(s.tags), 'created_at', s.created_at,
        'current', case when cur.key_hash is not null then seo_internal.metrics(cur.clicks, cur.impressions, cur.avg_position) end,
        'previous', case when prev.key_hash is not null then seo_internal.metrics(prev.clicks, prev.impressions, prev.avg_position) end,
        'observed_in_range', cur.key_hash is not null,
        'intent', coalesce(i.intent, 'unknown'), 'intent_signals', coalesce(i.signals, '[]'::jsonb)))), '[]'::jsonb)
  into rows_json
  from public.seo_saved_keywords as s
  left join cur on cur.key_hash = s.keyword_hash
  left join prev on prev.key_hash = s.keyword_hash
  left join public.seo_keyword_intents as i on i.project_id = p_project_id and i.keyword_hash = s.keyword_hash
  where s.project_id = p_project_id and (pattern is null or s.keyword ilike pattern)
    and (tag_filter is null or s.tags && tag_filter) and (source_filter is null or s.source = any (source_filter));
  return jsonb_build_object('status', 'ok',
    'tags', coalesce((select jsonb_agg(distinct tag order by tag) from public.seo_saved_keywords as s, unnest(s.tags) as tag
      where s.project_id = p_project_id), '[]'::jsonb))
    || seo_internal.page_of(rows_json, anchor, page_size, 'seo_saved', binding);
end;
$$;

-- ---------------------------------------------------------------------------
-- Recommendations
-- ---------------------------------------------------------------------------

create function seo_internal.recommendation_item(p_id uuid)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object('id', r.id, 'fingerprint', encode(r.fingerprint, 'hex'), 'type', r.type, 'engine_version', r.engine_version,
    'status', r.status, 'priority', r.priority, 'priority_basis', r.priority_basis, 'subject_kind', r.subject_kind,
    'subject_query', r.subject_query, 'subject_topic', r.subject_topic, 'subject_page', r.subject_page_display,
    'page_key', encode(r.subject_page_key_hash, 'hex'), 'audit_page_id', r.audit_page_id, 'title', r.title,
    'explanation', r.explanation, 'next_action', r.next_action, 'limitations', to_jsonb(r.limitations),
    'evidence', r.evidence_display, 'sources', to_jsonb(r.sources), 'period_start', r.period_start, 'period_end', r.period_end,
    'compare_start', r.compare_start, 'compare_end', r.compare_end, 'first_detected_at', r.first_detected_at,
    'last_detected_at', r.last_detected_at)
  from (select id, fingerprint, type, engine_version, status, priority, priority_basis, subject_kind, subject_query, subject_topic,
          subject_page_display, subject_page_key_hash, audit_page_id, title, explanation, next_action, limitations, evidence_display,
          sources, period_start, period_end, compare_start, compare_end, first_detected_at, last_detected_at
        from public.seo_recommendations where id = p_id) as r;
$$;
revoke all on function seo_internal.recommendation_item(uuid) from public, anon;
grant execute on function seo_internal.recommendation_item(uuid) to authenticated, service_role;

create function public.seo_recommendation_list(p_project_id uuid, p_filters jsonb default '{}', p_cursor text default null,
  p_limit integer default null)
returns jsonb
language plpgsql
stable
set search_path = ''
set plan_cache_mode = force_custom_plan
as $$
declare
  types_all text[] := array['low_ctr', 'near_first_page', 'declining_performance', 'metadata_alignment', 'possible_overlap',
    'weak_metadata', 'technical_issue_with_demand', 'intent_mismatch', 'topic_coverage'];
  filters jsonb := audit_internal.filters(p_filters, array['type', 'priority', 'status', 'source', 'q']);
  type_filter text[] := audit_internal.text_list(filters, 'type', types_all);
  priority_filter text[] := audit_internal.text_list(filters, 'priority', array['high', 'medium', 'low']);
  status_filter text := coalesce(audit_internal.one_of(filters, 'status', array['open', 'no_longer_detected']), 'open');
  source_list text[] := audit_internal.text_list(filters, 'source',
    array['search_console', 'website_audit', 'business_context', 'intent_inference', 'content_candidates']);
  pattern text := audit_internal.search_pattern(filters);
  page_size integer := audit_internal.page_limit(p_limit);
  binding text;
  anchor text;
  rows_json jsonb;
  counts jsonb;
begin
  if not seo_internal.project_ok(p_project_id) then
    return jsonb_build_object('status', 'not_found');
  end if;
  binding := audit_internal.binding(array['seo_recs', p_project_id::text, array_to_string(type_filter, ','), array_to_string(priority_filter, ','),
    status_filter, array_to_string(source_list, ','), pattern]);
  anchor := audit_internal.cursor_anchor(p_cursor, 'seo_recs', binding);
  if anchor is not null and anchor !~ '^[0-9a-f]{64}$' then
    perform audit_internal.fail('INVALID_CURSOR', 'malformed cursor');
  end if;
  with base as (
    select r.id, r.fingerprint, r.type, r.priority, r.title from public.seo_recommendations as r
    where r.project_id = p_project_id and r.status = status_filter
      and (source_list is null or r.sources && source_list)
      and (pattern is null or r.title ilike pattern or r.subject_query ilike pattern or r.subject_topic ilike pattern
           or r.subject_page_display ilike pattern)
  )
  select
    jsonb_build_object(
      'by_type', (select coalesce(jsonb_object_agg(t.type, t.n), '{}'::jsonb) from (select type, count(*) as n from base
        where priority_filter is null or priority = any (priority_filter) group by type) as t),
      'by_priority', (select coalesce(jsonb_object_agg(p.priority, p.n), '{}'::jsonb) from (select priority, count(*) as n from base
        where type_filter is null or type = any (type_filter) group by priority) as p)),
    coalesce((select jsonb_agg(jsonb_build_object(
        'k1', case b.priority when 'high' then 1 when 'medium' then 2 else 3 end,
        'k2', b.type || '|' || b.title, 'a', encode(b.fingerprint, 'hex'), 'item', seo_internal.recommendation_item(b.id)))
      from base as b where (type_filter is null or b.type = any (type_filter)) and (priority_filter is null or b.priority = any (priority_filter))), '[]'::jsonb)
  into counts, rows_json;
  return jsonb_build_object('status', 'ok', 'counts', counts,
    'insights', (select jsonb_build_object('generated_at', s.generated_at, 'engine_version', s.engine_version,
        'search_console_included', s.search_console_included, 'audit_run_id', s.audit_run_id,
        'period_start', s.period_start, 'period_end', s.period_end, 'compare_start', s.compare_start, 'compare_end', s.compare_end)
      from public.seo_insight_state as s where s.project_id = p_project_id))
    || seo_internal.page_of(rows_json, anchor, page_size, 'seo_recs', binding);
end;
$$;

create function public.seo_recommendation(p_project_id uuid, p_recommendation_id uuid)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select coalesce((select jsonb_build_object('status', 'ok', 'recommendation', seo_internal.recommendation_item(r.id))
    from public.seo_recommendations as r where r.project_id = p_project_id and r.id = p_recommendation_id),
    jsonb_build_object('status', 'not_found'));
$$;

-- ---------------------------------------------------------------------------
-- Grants: authenticated and service_role execute the reads; nothing else
-- ---------------------------------------------------------------------------

revoke all on function public.seo_status(uuid), public.seo_performance(uuid, text, date, date, date, date),
  public.seo_rows(uuid, text, text, date, date, date, date, jsonb, text, text, integer),
  public.seo_query(uuid, text, text, date, date, date, date),
  public.seo_pages(uuid, text, date, date, date, date, jsonb, text, text, integer),
  public.seo_page(uuid, text, text, date, date, date, date),
  public.seo_candidates(uuid, jsonb, text, text, integer),
  public.seo_saved_keywords_list(uuid, text, date, date, date, date, jsonb, text, integer),
  public.seo_recommendation_list(uuid, jsonb, text, integer), public.seo_recommendation(uuid, uuid)
  from public, anon;
grant execute on function public.seo_status(uuid), public.seo_performance(uuid, text, date, date, date, date),
  public.seo_rows(uuid, text, text, date, date, date, date, jsonb, text, text, integer),
  public.seo_query(uuid, text, text, date, date, date, date),
  public.seo_pages(uuid, text, date, date, date, date, jsonb, text, text, integer),
  public.seo_page(uuid, text, text, date, date, date, date),
  public.seo_candidates(uuid, jsonb, text, text, integer),
  public.seo_saved_keywords_list(uuid, text, date, date, date, date, jsonb, text, integer),
  public.seo_recommendation_list(uuid, jsonb, text, integer), public.seo_recommendation(uuid, uuid)
  to authenticated, service_role;
