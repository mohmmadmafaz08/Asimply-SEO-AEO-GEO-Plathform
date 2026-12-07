-- M5 advanced SEO intelligence (engine seo-v2), engine functions. Replaces (same signatures, grants kept):
-- * seo_engine_inputs: adds the previous period query+page rows and coverage (cannibalization across periods);
-- * seo_audit_inputs: adds internal links between audited pages (no new crawl) and stored Google URL inspections;
-- * seo_store_insights: stores effort, validation, related and the thresholds the generation used;
-- * seo_select_property / seo_disconnect: also delete URL inspections (Google data) with the other observations.

create or replace function public.seo_engine_inputs(p_project_id uuid, p_search_type text, p_start date, p_end date,
  p_compare_start date, p_compare_end date)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
begin
  perform seo_internal.check_search_type(p_search_type);
  perform seo_internal.check_ranges(p_start, p_end, p_compare_start, p_compare_end);
  return jsonb_build_object(
    'current', seo_internal.totals(p_project_id, p_search_type, p_start, p_end),
    'previous', case when p_compare_start is not null then seo_internal.totals(p_project_id, p_search_type, p_compare_start, p_compare_end) end,
    'coverage', jsonb_build_object(
      'query', seo_internal.coverage(p_project_id, p_search_type, 'query', p_start, p_end),
      'query_previous', case when p_compare_start is not null then seo_internal.coverage(p_project_id, p_search_type, 'query', p_compare_start, p_compare_end) end,
      'page', seo_internal.coverage(p_project_id, p_search_type, 'page', p_start, p_end),
      'page_previous', case when p_compare_start is not null then seo_internal.coverage(p_project_id, p_search_type, 'page', p_compare_start, p_compare_end) end,
      'query_page', seo_internal.coverage(p_project_id, p_search_type, 'query_page', p_start, p_end),
      'query_page_previous', case when p_compare_start is not null then seo_internal.coverage(p_project_id, p_search_type, 'query_page', p_compare_start, p_compare_end) end),
    'queries', coalesce((
      select jsonb_agg(jsonb_build_object('query', cur.key_display, 'clicks', cur.clicks, 'impressions', cur.impressions,
          'position', cur.avg_position, 'prev_clicks', prev.clicks, 'prev_impressions', prev.impressions, 'prev_position', prev.avg_position)
        order by cur.impressions desc, cur.key_display)
      from (select * from seo_internal.dimension_agg(p_project_id, p_search_type, 'query', p_start, p_end)
            order by impressions desc, key_display limit 2000) as cur
      left join seo_internal.dimension_agg(p_project_id, p_search_type, 'query', coalesce(p_compare_start, p_start), coalesce(p_compare_end, p_start)) as prev
        on p_compare_start is not null and prev.key_hash = cur.key_hash), '[]'::jsonb),
    -- Queries seen only in the previous period (lost queries), for change detection.
    'queries_lost', coalesce((
      select jsonb_agg(jsonb_build_object('query', prev.key_display, 'prev_clicks', prev.clicks, 'prev_impressions', prev.impressions,
          'prev_position', prev.avg_position) order by prev.impressions desc, prev.key_display)
      from (select * from seo_internal.dimension_agg(p_project_id, p_search_type, 'query', p_compare_start, p_compare_end) as a
            where p_compare_start is not null and not exists (select 1 from public.gsc_dimension_daily as row
              where row.project_id = p_project_id and row.search_type = p_search_type and row.dimension = 'query'
                and row.key_hash = a.key_hash and row.date between p_start and p_end)
            order by a.impressions desc, a.key_display limit 500) as prev), '[]'::jsonb),
    'pages', coalesce((
      select jsonb_agg(jsonb_build_object('page', raw.key, 'page_key_hash', encode(cur.page_key_hash, 'hex'), 'clicks', cur.clicks,
          'impressions', cur.impressions, 'position', cur.avg_position, 'prev_clicks', prev.clicks,
          'prev_impressions', prev.impressions, 'prev_position', prev.avg_position)
        order by cur.impressions desc, cur.key_display)
      from (select * from seo_internal.dimension_agg(p_project_id, p_search_type, 'page', p_start, p_end)
            order by impressions desc, key_display limit 1000) as cur
      cross join lateral (select row.key from public.gsc_dimension_daily as row
        where row.project_id = p_project_id and row.dimension = 'page' and row.key_hash = cur.key_hash limit 1) as raw
      left join seo_internal.dimension_agg(p_project_id, p_search_type, 'page', coalesce(p_compare_start, p_start), coalesce(p_compare_end, p_start)) as prev
        on p_compare_start is not null and prev.key_hash = cur.key_hash), '[]'::jsonb),
    'query_pages', coalesce((
      select jsonb_agg(jsonb_build_object('query', cur.key_display, 'page', raw.key2, 'page_key_hash', encode(cur.page_key_hash, 'hex'),
          'clicks', cur.clicks, 'impressions', cur.impressions, 'position', cur.avg_position)
        order by cur.impressions desc, cur.key_display)
      from (select * from seo_internal.dimension_agg(p_project_id, p_search_type, 'query_page', p_start, p_end)
            order by impressions desc, key_display, key2_display limit 5000) as cur
      cross join lateral (select row.key2 from public.gsc_dimension_daily as row
        where row.project_id = p_project_id and row.dimension = 'query_page' and row.key_hash = cur.key_hash
          and row.key2_hash = cur.key2_hash limit 1) as raw), '[]'::jsonb),
    'query_pages_previous', coalesce((
      select jsonb_agg(jsonb_build_object('query', prev.key_display, 'page', raw.key2, 'page_key_hash', encode(prev.page_key_hash, 'hex'),
          'clicks', prev.clicks, 'impressions', prev.impressions, 'position', prev.avg_position)
        order by prev.impressions desc, prev.key_display)
      from (select * from seo_internal.dimension_agg(p_project_id, p_search_type, 'query_page', p_compare_start, p_compare_end)
            where p_compare_start is not null order by impressions desc, key_display, key2_display limit 5000) as prev
      cross join lateral (select row.key2 from public.gsc_dimension_daily as row
        where row.project_id = p_project_id and row.dimension = 'query_page' and row.key_hash = prev.key_hash
          and row.key2_hash = prev.key2_hash limit 1) as raw), '[]'::jsonb));
end;
$$;

-- The latest successful analysis run with pages, headings, website findings and the internal links between its
-- audited pages (stored by the crawl; no new request), plus the project stored URL inspections.
create or replace function public.seo_audit_inputs(p_project_id uuid)
returns jsonb
language sql
stable
set search_path = ''
as $$
  with latest as (
    select run.id, run.scope, run.finished_at from public.analysis_runs as run
    where run.project_id = p_project_id and run.status = 'succeeded'
    order by run.finished_at desc nulls last, run.created_at desc limit 1
  )
  select (case when latest.id is null then jsonb_build_object('run', null) else jsonb_build_object(
    'run', jsonb_build_object('id', latest.id, 'scope', latest.scope, 'finished_at', latest.finished_at),
    'pages', coalesce((select jsonb_agg(jsonb_build_object('id', page.id, 'url', coalesce(page.normalized_url, page.url),
        'url_key_hash', encode(page.url_key_hash, 'hex'), 'http_status', page.http_status,
        'fetch_status', coalesce(page.fetch_status, 'fetched'), 'title', page.title, 'meta_description', page.meta_description,
        'indexability', page.indexability, 'depth', page.depth, 'headings', coalesce((
          select jsonb_agg(jsonb_build_object('level', heading.level, 'text', heading.text, 'landmark', heading.in_landmark)
            order by heading.position)
          from public.analysis_page_headings as heading where heading.page_id = page.id), page.headings))
      order by page.id) from public.analysis_pages as page where page.run_id = latest.id), '[]'::jsonb),
    'findings', coalesce((select jsonb_agg(jsonb_build_object('id', finding.id, 'page_id', finding.page_id, 'rule_id', finding.rule_id,
        'category', finding.category, 'severity', finding.severity, 'title', finding.title) order by finding.severity_rank, finding.id)
      from public.analysis_findings as finding
      where finding.run_id = latest.id and finding.page_id is not null and finding.attribution = 'website'), '[]'::jsonb),
    'links', coalesce((select jsonb_agg(jsonb_build_object('from', edge.from_id, 'to', edge.to_id, 'anchor', edge.anchor_text,
        'landmark', edge.in_landmark) order by edge.from_id, edge.to_id)
      from (select distinct on (link.page_id, target.id) link.page_id as from_id, target.id as to_id, link.anchor_text, link.in_landmark
            from public.analysis_page_links as link
            join public.analysis_pages as target on target.run_id = link.run_id and target.url_hash = link.to_url_hash
            where link.run_id = latest.id and link.is_internal and not link.is_fragment and target.id <> link.page_id
            order by link.page_id, target.id, (link.in_landmark = 'main') desc, link.id
            limit 20000) as edge), '[]'::jsonb)) end)
    || jsonb_build_object('inspections', coalesce((select jsonb_agg(jsonb_build_object('page_key', encode(inspection.page_key, 'hex'),
        'verdict', inspection.verdict, 'coverage_state', inspection.coverage_state, 'indexing_state', inspection.indexing_state,
        'robots_txt_state', inspection.robots_txt_state, 'page_fetch_state', inspection.page_fetch_state,
        'last_crawl_time', inspection.last_crawl_time, 'canonical_match', inspection.canonical_match,
        'inspected_at', inspection.inspected_at) order by inspection.page_key)
      from public.gsc_url_inspections as inspection
      join public.gsc_connections as connection on connection.project_id = inspection.project_id
        and connection.property_url = inspection.property_url
      where inspection.project_id = p_project_id), '[]'::jsonb))
  from (select 1) as one left join latest on true;
$$;

create or replace function public.seo_store_insights(p_project_id uuid, p_payload jsonb)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  org uuid;
  -- clock_timestamp: two generations in one transaction must still be ordered.
  generation timestamptz := clock_timestamp();
  period jsonb := p_payload -> 'period';
  open_count integer;
begin
  select organization_id into org from public.projects where id = p_project_id;
  if org is null then
    raise exception 'project not found' using errcode = 'P0002';
  end if;
  if jsonb_typeof(p_payload -> 'candidates') <> 'array' or jsonb_array_length(p_payload -> 'candidates') > 500
    or jsonb_typeof(p_payload -> 'intents') <> 'array' or jsonb_array_length(p_payload -> 'intents') > 5000
    or jsonb_typeof(p_payload -> 'recommendations') <> 'array' or jsonb_array_length(p_payload -> 'recommendations') > 600
    or (p_payload -> 'thresholds' is not null and jsonb_typeof(p_payload -> 'thresholds') <> 'object') then
    raise exception 'invalid insight payload' using errcode = '22023';
  end if;

  delete from public.seo_content_candidates where project_id = p_project_id;
  insert into public.seo_content_candidates (project_id, organization_id, run_id, phrase, page_count, occurrences, page_ids,
    business_terms, relevance, extractor_version)
  select p_project_id, org, (p_payload ->> 'audit_run_id')::uuid, item ->> 'phrase', (item ->> 'page_count')::integer,
    item -> 'occurrences', array(select jsonb_array_elements_text(item -> 'page_ids'))::uuid[],
    array(select jsonb_array_elements_text(item -> 'business_terms')), item ->> 'relevance', p_payload ->> 'extractor_version'
  from jsonb_array_elements(p_payload -> 'candidates') as item;

  insert into public.seo_keyword_intents (project_id, organization_id, keyword, intent, signals, classifier_version, classified_at)
  select p_project_id, org, item ->> 'keyword', item ->> 'intent', item -> 'signals', p_payload ->> 'classifier_version', generation
  from jsonb_array_elements(p_payload -> 'intents') as item
  on conflict (project_id, keyword_hash) do update set intent = excluded.intent, signals = excluded.signals,
    classifier_version = excluded.classifier_version, classified_at = excluded.classified_at;

  insert into public.seo_recommendations (project_id, organization_id, fingerprint, type, engine_version, status, priority,
    priority_basis, subject_kind, subject_query, subject_topic, subject_page, subject_page_key_hash, audit_page_id, title,
    explanation, next_action, limitations, evidence, sources, period_start, period_end, compare_start, compare_end,
    effort, validation, related, first_detected_at, last_detected_at)
  select p_project_id, org, seo_internal.hex32(item ->> 'fingerprint'), item ->> 'type', p_payload ->> 'engine_version', 'open',
    item ->> 'priority', item ->> 'priority_basis', item ->> 'subject_kind', item ->> 'subject_query', item ->> 'subject_topic',
    item ->> 'subject_page', seo_internal.hex32(item ->> 'subject_page_key_hash'), (item ->> 'audit_page_id')::uuid,
    item ->> 'title', item ->> 'explanation', item ->> 'next_action',
    array(select jsonb_array_elements_text(item -> 'limitations')), item -> 'evidence',
    array(select jsonb_array_elements_text(item -> 'sources')),
    (item ->> 'period_start')::date, (item ->> 'period_end')::date, (item ->> 'compare_start')::date, (item ->> 'compare_end')::date,
    item ->> 'effort', item ->> 'validation', coalesce(item -> 'related', '[]'::jsonb), generation, generation
  from jsonb_array_elements(p_payload -> 'recommendations') as item
  on conflict (project_id, fingerprint) do update set type = excluded.type, engine_version = excluded.engine_version,
    status = 'open', priority = excluded.priority, priority_basis = excluded.priority_basis, subject_kind = excluded.subject_kind,
    subject_query = excluded.subject_query, subject_topic = excluded.subject_topic, subject_page = excluded.subject_page,
    subject_page_key_hash = excluded.subject_page_key_hash, audit_page_id = excluded.audit_page_id, title = excluded.title,
    explanation = excluded.explanation, next_action = excluded.next_action, limitations = excluded.limitations,
    evidence = excluded.evidence, sources = excluded.sources, period_start = excluded.period_start,
    period_end = excluded.period_end, compare_start = excluded.compare_start, compare_end = excluded.compare_end,
    effort = excluded.effort, validation = excluded.validation, related = excluded.related,
    last_detected_at = excluded.last_detected_at;

  update public.seo_recommendations set status = 'no_longer_detected'
  where project_id = p_project_id and status = 'open' and last_detected_at < generation;
  select count(*) into open_count from public.seo_recommendations where project_id = p_project_id and status = 'open';

  insert into public.seo_insight_state (project_id, organization_id, engine_version, classifier_version, extractor_version,
    generated_at, audit_run_id, search_console_included, period_start, period_end, compare_start, compare_end,
    recommendations_open, candidates, thresholds)
  values (p_project_id, org, p_payload ->> 'engine_version', p_payload ->> 'classifier_version', p_payload ->> 'extractor_version',
    generation, (p_payload ->> 'audit_run_id')::uuid, coalesce((p_payload ->> 'search_console_included')::boolean, false),
    (period ->> 'start')::date, (period ->> 'end')::date, (period ->> 'compare_start')::date, (period ->> 'compare_end')::date,
    open_count, jsonb_array_length(p_payload -> 'candidates'), p_payload -> 'thresholds')
  on conflict (project_id) do update set engine_version = excluded.engine_version, classifier_version = excluded.classifier_version,
    extractor_version = excluded.extractor_version, generated_at = excluded.generated_at, audit_run_id = excluded.audit_run_id,
    search_console_included = excluded.search_console_included, period_start = excluded.period_start,
    period_end = excluded.period_end, compare_start = excluded.compare_start, compare_end = excluded.compare_end,
    recommendations_open = excluded.recommendations_open, candidates = excluded.candidates, thresholds = excluded.thresholds;

  return jsonb_build_object('recommendations_open', open_count, 'candidates', jsonb_array_length(p_payload -> 'candidates'),
    'intents', jsonb_array_length(p_payload -> 'intents'));
end;
$$;

-- Google-derived data of a project: observations, intents, URL inspections and the recommendations built on them.
create function seo_internal.delete_google_data(p_project_id uuid)
returns bigint
language plpgsql
set search_path = ''
as $$
declare
  deleted_rows bigint;
begin
  delete from public.gsc_dimension_daily where project_id = p_project_id;
  get diagnostics deleted_rows = row_count;
  delete from public.gsc_daily_totals where project_id = p_project_id;
  delete from public.gsc_fetched_days where project_id = p_project_id;
  delete from public.gsc_url_inspections where project_id = p_project_id;
  delete from public.seo_keyword_intents where project_id = p_project_id;
  delete from public.seo_recommendations where project_id = p_project_id
    and ('search_console' = any (sources) or 'url_inspection' = any (sources));
  delete from public.seo_insight_state where project_id = p_project_id;
  return deleted_rows;
end;
$$;
revoke all on function seo_internal.delete_google_data(uuid) from public, anon, authenticated;
grant execute on function seo_internal.delete_google_data(uuid) to service_role;

create or replace function public.seo_select_property(p_project_id uuid, p_property_url text, p_property_type text, p_permission_level text)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  connection_row public.gsc_connections%rowtype;
  changed boolean;
begin
  select * into connection_row from public.gsc_connections where project_id = p_project_id for update;
  if connection_row.id is null or connection_row.status not in ('authorized', 'active')
    or connection_row.refresh_token_ciphertext is null then
    raise exception 'Search Console is not authorized for this project' using errcode = 'SC002';
  end if;
  changed := connection_row.property_url is distinct from p_property_url;
  if changed and connection_row.property_url is not null then
    update public.gsc_sync_runs set status = 'failed', error_code = 'PROPERTY_CHANGED',
        error_message = 'The Search Console property was changed.', finished_at = now()
    where project_id = p_project_id and status in ('queued', 'running');
    perform seo_internal.delete_google_data(p_project_id);
  end if;
  update public.gsc_connections
  set status = 'active', property_url = p_property_url, property_type = p_property_type, permission_level = p_permission_level,
      property_selected_at = case when changed then now() else coalesce(property_selected_at, now()) end,
      last_error_code = null, last_error_at = null, updated_at = now()
  where id = connection_row.id;
  return jsonb_build_object('changed', changed, 'data_deleted', changed and connection_row.property_url is not null);
end;
$$;

create or replace function public.seo_disconnect(p_project_id uuid, p_delete_data boolean)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  deleted_rows bigint := 0;
begin
  update public.gsc_connections
  set status = 'disconnected', refresh_token_ciphertext = null, refresh_token_nonce = null, key_version = null,
      disconnected_at = now(), updated_at = now()
  where project_id = p_project_id;
  if not found then
    return jsonb_build_object('status', 'not_connected');
  end if;
  update public.gsc_sync_runs set status = 'failed', error_code = 'DISCONNECTED',
      error_message = 'Search Console was disconnected.', finished_at = now()
  where project_id = p_project_id and status in ('queued', 'running');
  if p_delete_data then
    deleted_rows := seo_internal.delete_google_data(p_project_id);
  end if;
  return jsonb_build_object('status', 'disconnected', 'data_deleted', p_delete_data, 'rows_deleted', deleted_rows);
end;
$$;
