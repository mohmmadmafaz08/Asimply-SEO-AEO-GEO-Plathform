-- M5 advanced SEO intelligence (engine seo-v2), read functions. Security invoker under RLS, display columns only.
-- Replaces (same signatures, grants kept): recommendation_item (effort, validation, related), seo_recommendation_list
-- (new types), seo_status (saved thresholds, applied thresholds, URL inspection summary), seo_page (Google reported
-- index status, kept apart from the audit indexability). New: seo_changes (period-over-period change detection).

create or replace function seo_internal.recommendation_item(p_id uuid)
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
    'last_detected_at', r.last_detected_at, 'effort', r.effort, 'validation', r.validation, 'related', r.related)
  from (select id, fingerprint, type, engine_version, status, priority, priority_basis, subject_kind, subject_query, subject_topic,
          subject_page_display, subject_page_key_hash, audit_page_id, title, explanation, next_action, limitations, evidence_display,
          sources, period_start, period_end, compare_start, compare_end, first_detected_at, last_detected_at, effort, validation, related
        from public.seo_recommendations where id = p_id) as r;
$$;

create or replace function public.seo_recommendation_list(p_project_id uuid, p_filters jsonb default '{}', p_cursor text default null,
  p_limit integer default null)
returns jsonb
language plpgsql
stable
set search_path = ''
set plan_cache_mode = force_custom_plan
as $$
declare
  types_all text[] := array['low_ctr', 'near_first_page', 'declining_performance', 'metadata_alignment', 'possible_overlap',
    'weak_metadata', 'technical_issue_with_demand', 'intent_mismatch', 'topic_coverage', 'emerging_query', 'declining_query',
    'content_gap', 'internal_link', 'indexing_conflict'];
  filters jsonb := audit_internal.filters(p_filters, array['type', 'priority', 'status', 'source', 'q']);
  type_filter text[] := audit_internal.text_list(filters, 'type', types_all);
  priority_filter text[] := audit_internal.text_list(filters, 'priority', array['high', 'medium', 'low']);
  status_filter text := coalesce(audit_internal.one_of(filters, 'status', array['open', 'no_longer_detected']), 'open');
  source_list text[] := audit_internal.text_list(filters, 'source',
    array['search_console', 'website_audit', 'business_context', 'intent_inference', 'content_candidates', 'url_inspection', 'site_links']);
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
        'period_start', s.period_start, 'period_end', s.period_end, 'compare_start', s.compare_start, 'compare_end', s.compare_end,
        'thresholds', s.thresholds)
      from public.seo_insight_state as s where s.project_id = p_project_id))
    || seo_internal.page_of(rows_json, anchor, page_size, 'seo_recs', binding);
end;
$$;

create or replace function public.seo_status(p_project_id uuid)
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
        'candidates', s.candidates, 'thresholds', s.thresholds)
      from public.seo_insight_state as s where s.project_id = p_project_id),
    'settings', (select jsonb_build_object('thresholds', s.thresholds, 'updated_at', s.updated_at)
      from public.seo_settings as s where s.project_id = p_project_id),
    'inspections', (select jsonb_build_object('total', coalesce(sum(v.n), 0),
        'by_verdict', coalesce(jsonb_object_agg(v.verdict, v.n) filter (where v.verdict is not null), '{}'::jsonb),
        'last_inspected_at', max(v.last_at))
      from (select coalesce(i.verdict, 'VERDICT_UNSPECIFIED') as verdict, count(*) as n, max(i.inspected_at) as last_at
            from public.gsc_url_inspections as i
            join public.gsc_connections as c on c.project_id = i.project_id and c.property_url = i.property_url
            where i.project_id = p_project_id group by 1) as v),
    'audit', (select jsonb_build_object('run_id', run.id, 'scope', run.scope, 'finished_at', run.finished_at,
        'pages', (select count(*) from public.analysis_pages as page where page.run_id = run.id))
      from public.analysis_runs as run where run.id = latest));
end;
$$;

create or replace function public.seo_page(p_project_id uuid, p_search_type text, p_page_key text, p_start date, p_end date,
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
    -- Google reported index status for the current property (URL Inspection), never mixed with the audit indexability.
    'inspection', (select jsonb_build_object('url', i.page_url_display, 'property_url', i.property_url, 'verdict', i.verdict,
        'coverage_state', i.coverage_state, 'indexing_state', i.indexing_state, 'robots_txt_state', i.robots_txt_state,
        'page_fetch_state', i.page_fetch_state, 'crawled_as', i.crawled_as, 'last_crawl_time', i.last_crawl_time,
        'google_canonical', i.google_canonical_display, 'user_canonical', i.user_canonical_display, 'canonical_match', i.canonical_match,
        'inspected_at', i.inspected_at, 'last_error_code', i.last_error_code, 'last_error_at', i.last_error_at)
      from public.gsc_url_inspections as i
      join public.gsc_connections as c on c.project_id = i.project_id and c.property_url = i.property_url
      where i.project_id = p_project_id and i.page_key = target_key),
    'recommendations', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'type', r.type, 'priority', r.priority, 'title', r.title)
        order by r.priority, r.title)
      from public.seo_recommendations as r where r.project_id = p_project_id and r.status = 'open'
        and r.subject_page_key_hash = target_key), '[]'::jsonb));
end;
$$;

-- ---------------------------------------------------------------------------
-- Change detection between two equal, final reporting periods
-- ---------------------------------------------------------------------------

-- Rows of one dimension in a range keyed like the lists: queries by key_hash, pages by their normalized page key.
-- Clicks and impressions are sums; position is impression-weighted (same rules as dimension_agg).
create function seo_internal.change_rows(p_project_id uuid, p_search_type text, p_dimension text, p_start date, p_end date)
returns table (change_key bytea, key_display text, clicks bigint, impressions bigint, avg_position numeric)
language sql
stable
set search_path = ''
as $$
  select case when p_dimension = 'page' then coalesce(a.page_key_hash, a.key_hash) else a.key_hash end, min(a.key_display),
    sum(a.clicks)::bigint, sum(a.impressions)::bigint,
    round(sum(a.avg_position * a.impressions) filter (where a.avg_position is not null and a.impressions > 0)
      / nullif(sum(a.impressions) filter (where a.avg_position is not null and a.impressions > 0), 0), 2)
  from seo_internal.dimension_agg(p_project_id, p_search_type, p_dimension, p_start, p_end) as a
  group by 1;
$$;
revoke all on function seo_internal.change_rows(uuid, text, text, date, date) from public, anon, authenticated;
grant execute on function seo_internal.change_rows(uuid, text, text, date, date) to authenticated, service_role;

-- kind: gains / losses (present in both periods, clicks up / down; ties broken by impressions), new (only in the current
-- period), lost (only in the previous period). A row counts when it reached p_min_impressions in either period.
-- comparable is true only when every day of both periods was fetched and no day hit the row limit; otherwise new and
-- lost can be artefacts of missing or truncated days and the UI says so. Rows Google withholds (anonymized queries) are reported as the unattributed part of
-- the property totals.
create function public.seo_changes(p_project_id uuid, p_search_type text, p_dimension text, p_kind text, p_start date, p_end date,
  p_compare_start date, p_compare_end date, p_min_impressions integer default 10, p_cursor text default null, p_limit integer default null)
returns jsonb
language plpgsql
stable
set search_path = ''
set plan_cache_mode = force_custom_plan
as $$
declare
  page_size integer := audit_internal.page_limit(p_limit);
  binding text;
  anchor text;
  rows_json jsonb;
  counts jsonb;
  sums jsonb;
  coverage_now jsonb;
  coverage_then jsonb;
begin
  perform seo_internal.check_search_type(p_search_type);
  perform seo_internal.check_ranges(p_start, p_end, p_compare_start, p_compare_end);
  if p_compare_start is null then
    perform audit_internal.fail('INVALID_RANGE', 'change detection needs a comparison range');
  end if;
  if p_dimension is null or p_dimension not in ('query', 'page') then
    perform audit_internal.fail('INVALID_FILTER', 'dimension must be query or page');
  end if;
  if p_kind is null or p_kind not in ('gains', 'losses', 'new', 'lost') then
    perform audit_internal.fail('INVALID_FILTER', 'kind must be gains, losses, new or lost');
  end if;
  if p_min_impressions is null or p_min_impressions < 0 or p_min_impressions > 100000 then
    perform audit_internal.fail('INVALID_FILTER', 'minimum impressions must be between 0 and 100000');
  end if;
  if not seo_internal.project_ok(p_project_id) then
    return jsonb_build_object('status', 'not_found');
  end if;
  binding := audit_internal.binding(array['seo_changes', p_project_id::text, p_search_type, p_dimension, p_kind, p_start::text,
    p_end::text, p_compare_start::text, p_compare_end::text, p_min_impressions::text]);
  anchor := audit_internal.cursor_anchor(p_cursor, 'seo_changes', binding);
  if anchor is not null and anchor !~ '^[0-9a-f]{64}$' then
    perform audit_internal.fail('INVALID_CURSOR', 'malformed cursor');
  end if;
  coverage_now := seo_internal.coverage(p_project_id, p_search_type, p_dimension, p_start, p_end);
  coverage_then := seo_internal.coverage(p_project_id, p_search_type, p_dimension, p_compare_start, p_compare_end);

  with cur as materialized (
    select * from seo_internal.change_rows(p_project_id, p_search_type, p_dimension, p_start, p_end)
  ), prev as materialized (
    select * from seo_internal.change_rows(p_project_id, p_search_type, p_dimension, p_compare_start, p_compare_end)
  ), joined as materialized (
    select coalesce(cur.change_key, prev.change_key) as change_key, coalesce(cur.key_display, prev.key_display) as key_display,
      cur.clicks, cur.impressions, cur.avg_position, prev.clicks as p_clicks, prev.impressions as p_impressions,
      prev.avg_position as p_position,
      case when prev.change_key is null then 'new' when cur.change_key is null then 'lost'
           when cur.clicks > prev.clicks or (cur.clicks = prev.clicks and cur.impressions > prev.impressions) then 'gains'
           when cur.clicks < prev.clicks or (cur.clicks = prev.clicks and cur.impressions < prev.impressions) then 'losses'
           else 'unchanged' end as kind
    from cur full join prev on prev.change_key = cur.change_key
    where greatest(coalesce(cur.impressions, 0), coalesce(prev.impressions, 0)) >= p_min_impressions
  )
  select
    (select jsonb_build_object('gains', count(*) filter (where kind = 'gains'), 'losses', count(*) filter (where kind = 'losses'),
       'new', count(*) filter (where kind = 'new'), 'lost', count(*) filter (where kind = 'lost'),
       'unchanged', count(*) filter (where kind = 'unchanged')) from joined),
    (select jsonb_build_object('current_clicks', (select coalesce(sum(clicks), 0) from cur),
       'current_impressions', (select coalesce(sum(impressions), 0) from cur),
       'previous_clicks', (select coalesce(sum(clicks), 0) from prev),
       'previous_impressions', (select coalesce(sum(impressions), 0) from prev))),
    coalesce((select jsonb_agg(jsonb_build_object(
        'k1', case p_kind
          when 'gains' then -((clicks - p_clicks) * 1000000 + (impressions - p_impressions))
          when 'losses' then (clicks - p_clicks) * 1000000 + (impressions - p_impressions)
          when 'new' then -impressions
          else -p_impressions end,
        'k2', key_display, 'a', encode(change_key, 'hex'),
        'item', jsonb_build_object('key', key_display,
          'key_hash', case when p_dimension = 'query' then encode(change_key, 'hex') end,
          'page_key', case when p_dimension = 'page' then encode(change_key, 'hex') end,
          'kind', kind,
          'current', case when clicks is not null then seo_internal.metrics(clicks, impressions, avg_position) end,
          'previous', case when p_clicks is not null then seo_internal.metrics(p_clicks, p_impressions, p_position) end)))
      from joined where kind = p_kind), '[]'::jsonb)
  into counts, sums, rows_json;

  return jsonb_build_object('status', 'ok', 'dimension', p_dimension, 'kind', p_kind, 'min_impressions', p_min_impressions,
    'coverage', coverage_now, 'previous_coverage', coverage_then,
    'comparable', (coverage_now ->> 'days_fetched')::integer = (coverage_now ->> 'days_in_range')::integer
      and (coverage_then ->> 'days_fetched')::integer = (coverage_then ->> 'days_in_range')::integer
      and (coverage_now ->> 'days_truncated')::integer = 0 and (coverage_then ->> 'days_truncated')::integer = 0,
    'property', seo_internal.totals(p_project_id, p_search_type, p_start, p_end),
    'property_previous', seo_internal.totals(p_project_id, p_search_type, p_compare_start, p_compare_end),
    'row_sums', sums, 'counts', counts)
    || seo_internal.page_of(rows_json, anchor, page_size, 'seo_changes', binding);
end;
$$;

revoke all on function public.seo_changes(uuid, text, text, text, date, date, date, date, integer, text, integer) from public, anon, authenticated;
grant execute on function public.seo_changes(uuid, text, text, text, date, date, date, date, integer, text, integer)
  to authenticated, service_role;
