-- M5 (part 2): aggregation helpers shared by the engine and the read functions, the engine's bounded inputs and the
-- atomic writer of one insight generation. Writers and raw inputs are service_role only.

-- Aggregates Search Console rows of one dimension over a date range. Clicks and impressions are summed; CTR is
-- clicks / impressions; position is the impression-weighted mean of the daily average positions (Google's average
-- position is a mean over impressions, so weighting by impressions combines days exactly). Rows without a position
-- or without impressions do not contribute to the position.
create function seo_internal.dimension_agg(p_project_id uuid, p_search_type text, p_dimension text, p_start date, p_end date)
returns table (key_hash bytea, key2_hash bytea, key_display text, key2_display text, page_key_hash bytea, clicks bigint,
  impressions bigint, avg_position numeric, days integer)
language sql
stable
set search_path = ''
as $$
  select row.key_hash, row.key2_hash, row.key_display, row.key2_display, row.page_key_hash,
    sum(row.clicks)::bigint, sum(row.impressions)::bigint,
    round(sum(row.position * row.impressions) filter (where row.position is not null and row.impressions > 0)
      / nullif(sum(row.impressions) filter (where row.position is not null and row.impressions > 0), 0), 2),
    count(distinct row.date)::integer
  from public.gsc_dimension_daily as row
  where row.project_id = p_project_id and row.search_type = p_search_type and row.dimension = p_dimension
    and row.date between p_start and p_end
  group by row.key_hash, row.key2_hash, row.key_display, row.key2_display, row.page_key_hash;
$$;

-- Property totals over a range, with coverage. Metrics are null when no day of the range was fetched (unavailable,
-- never zero). A fetched day without a row is a day Google reported no data for.
create function seo_internal.totals(p_project_id uuid, p_search_type text, p_start date, p_end date)
returns jsonb
language sql
stable
set search_path = ''
as $$
  with fetched as (
    select count(*)::integer as days from public.gsc_fetched_days as day
    where day.project_id = p_project_id and day.search_type = p_search_type and day.dimension_set = 'date'
      and day.date between p_start and p_end
  ), sums as (
    select sum(total.clicks)::bigint as clicks, sum(total.impressions)::bigint as impressions,
      sum(total.position * total.impressions) filter (where total.position is not null and total.impressions > 0) as weighted,
      sum(total.impressions) filter (where total.position is not null and total.impressions > 0) as weight,
      count(*)::integer as days_with_data
    from public.gsc_daily_totals as total
    where total.project_id = p_project_id and total.search_type = p_search_type and total.date between p_start and p_end
  )
  select jsonb_build_object(
    'start', p_start, 'end', p_end, 'days_in_range', (p_end - p_start) + 1, 'days_fetched', fetched.days,
    'days_with_data', sums.days_with_data,
    'clicks', case when fetched.days > 0 then coalesce(sums.clicks, 0) end,
    'impressions', case when fetched.days > 0 then coalesce(sums.impressions, 0) end,
    'ctr', case when fetched.days > 0 and coalesce(sums.impressions, 0) > 0 then round(sums.clicks::numeric / sums.impressions, 6) end,
    'position', case when fetched.days > 0 and sums.weight > 0 then round(sums.weighted / sums.weight, 2) end)
  from fetched, sums;
$$;

-- Fetched days of a dimension set in a range (and how many of them hit the row cap).
create function seo_internal.coverage(p_project_id uuid, p_search_type text, p_dimension_set text, p_start date, p_end date)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object('days_in_range', (p_end - p_start) + 1, 'days_fetched', count(*)::integer,
    'days_truncated', count(*) filter (where day.truncated)::integer)
  from public.gsc_fetched_days as day
  where day.project_id = p_project_id and day.search_type = p_search_type and day.dimension_set = p_dimension_set
    and day.date between p_start and p_end;
$$;

-- Validates a reporting range and its optional comparison range (same length, earlier, within 16 months).
create function seo_internal.check_ranges(p_start date, p_end date, p_compare_start date, p_compare_end date)
returns void
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_start is null or p_end is null or p_start > p_end or p_end - p_start > 490 then
    perform audit_internal.fail('INVALID_RANGE', 'the range must be 1 to 491 days with start before end');
  end if;
  if (p_compare_start is null) <> (p_compare_end is null) then
    perform audit_internal.fail('INVALID_RANGE', 'a comparison range needs a start and an end');
  end if;
  if p_compare_start is not null and (p_compare_end - p_compare_start <> p_end - p_start or p_compare_end >= p_start) then
    perform audit_internal.fail('INVALID_RANGE', 'the comparison range must have the same length and end before the range');
  end if;
end;
$$;

create function seo_internal.check_search_type(p_search_type text)
returns void
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_search_type is null or p_search_type not in ('web', 'image', 'video', 'news') then
    perform audit_internal.fail('INVALID_FILTER', 'search type must be web, image, video or news');
  end if;
end;
$$;

revoke all on function seo_internal.dimension_agg(uuid, text, text, date, date), seo_internal.totals(uuid, text, date, date),
  seo_internal.coverage(uuid, text, text, date, date), seo_internal.check_ranges(date, date, date, date),
  seo_internal.check_search_type(text) from public, anon;
grant execute on function seo_internal.dimension_agg(uuid, text, text, date, date), seo_internal.totals(uuid, text, date, date),
  seo_internal.coverage(uuid, text, text, date, date), seo_internal.check_ranges(date, date, date, date),
  seo_internal.check_search_type(text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Engine inputs (service_role: raw page URLs)
-- ---------------------------------------------------------------------------

create function public.seo_engine_inputs(p_project_id uuid, p_search_type text, p_start date, p_end date,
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
      'query_page', seo_internal.coverage(p_project_id, p_search_type, 'query_page', p_start, p_end)),
    'queries', coalesce((
      select jsonb_agg(jsonb_build_object('query', cur.key_display, 'clicks', cur.clicks, 'impressions', cur.impressions,
          'position', cur.avg_position, 'prev_clicks', prev.clicks, 'prev_impressions', prev.impressions, 'prev_position', prev.avg_position)
        order by cur.impressions desc, cur.key_display)
      from (select * from seo_internal.dimension_agg(p_project_id, p_search_type, 'query', p_start, p_end)
            order by impressions desc, key_display limit 2000) as cur
      left join seo_internal.dimension_agg(p_project_id, p_search_type, 'query', coalesce(p_compare_start, p_start), coalesce(p_compare_end, p_start)) as prev
        on p_compare_start is not null and prev.key_hash = cur.key_hash), '[]'::jsonb),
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
          and row.key2_hash = cur.key2_hash limit 1) as raw), '[]'::jsonb));
end;
$$;

-- The latest successful analysis run of the project with its pages, headings and website findings (bounded by the
-- run's page cap, at most 500 pages). Page bodies are not stored, so these are the only content signals.
create function public.seo_audit_inputs(p_project_id uuid)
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
  select case when latest.id is null then jsonb_build_object('run', null) else jsonb_build_object(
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
      where finding.run_id = latest.id and finding.page_id is not null and finding.attribution = 'website'), '[]'::jsonb)) end
  from (select 1) as one left join latest on true;
$$;

-- ---------------------------------------------------------------------------
-- One insight generation, stored atomically
-- ---------------------------------------------------------------------------

create function seo_internal.hex32(p_value text)
returns bytea
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_value is null then
    return null;
  end if;
  if p_value !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid digest' using errcode = '22023';
  end if;
  return decode(p_value, 'hex');
end;
$$;
revoke all on function seo_internal.hex32(text) from public, anon;
grant execute on function seo_internal.hex32(text) to authenticated, service_role;

create function public.seo_store_insights(p_project_id uuid, p_payload jsonb)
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
    or jsonb_typeof(p_payload -> 'recommendations') <> 'array' or jsonb_array_length(p_payload -> 'recommendations') > 500 then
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
    first_detected_at, last_detected_at)
  select p_project_id, org, seo_internal.hex32(item ->> 'fingerprint'), item ->> 'type', p_payload ->> 'engine_version', 'open',
    item ->> 'priority', item ->> 'priority_basis', item ->> 'subject_kind', item ->> 'subject_query', item ->> 'subject_topic',
    item ->> 'subject_page', seo_internal.hex32(item ->> 'subject_page_key_hash'), (item ->> 'audit_page_id')::uuid,
    item ->> 'title', item ->> 'explanation', item ->> 'next_action',
    array(select jsonb_array_elements_text(item -> 'limitations')), item -> 'evidence',
    array(select jsonb_array_elements_text(item -> 'sources')),
    (item ->> 'period_start')::date, (item ->> 'period_end')::date, (item ->> 'compare_start')::date, (item ->> 'compare_end')::date,
    generation, generation
  from jsonb_array_elements(p_payload -> 'recommendations') as item
  on conflict (project_id, fingerprint) do update set type = excluded.type, engine_version = excluded.engine_version,
    status = 'open', priority = excluded.priority, priority_basis = excluded.priority_basis, subject_kind = excluded.subject_kind,
    subject_query = excluded.subject_query, subject_topic = excluded.subject_topic, subject_page = excluded.subject_page,
    subject_page_key_hash = excluded.subject_page_key_hash, audit_page_id = excluded.audit_page_id, title = excluded.title,
    explanation = excluded.explanation, next_action = excluded.next_action, limitations = excluded.limitations,
    evidence = excluded.evidence, sources = excluded.sources, period_start = excluded.period_start,
    period_end = excluded.period_end, compare_start = excluded.compare_start, compare_end = excluded.compare_end,
    last_detected_at = excluded.last_detected_at;

  update public.seo_recommendations set status = 'no_longer_detected'
  where project_id = p_project_id and status = 'open' and last_detected_at < generation;
  select count(*) into open_count from public.seo_recommendations where project_id = p_project_id and status = 'open';

  insert into public.seo_insight_state (project_id, organization_id, engine_version, classifier_version, extractor_version,
    generated_at, audit_run_id, search_console_included, period_start, period_end, compare_start, compare_end,
    recommendations_open, candidates)
  values (p_project_id, org, p_payload ->> 'engine_version', p_payload ->> 'classifier_version', p_payload ->> 'extractor_version',
    generation, (p_payload ->> 'audit_run_id')::uuid, coalesce((p_payload ->> 'search_console_included')::boolean, false),
    (period ->> 'start')::date, (period ->> 'end')::date, (period ->> 'compare_start')::date, (period ->> 'compare_end')::date,
    open_count, jsonb_array_length(p_payload -> 'candidates'))
  on conflict (project_id) do update set engine_version = excluded.engine_version, classifier_version = excluded.classifier_version,
    extractor_version = excluded.extractor_version, generated_at = excluded.generated_at, audit_run_id = excluded.audit_run_id,
    search_console_included = excluded.search_console_included, period_start = excluded.period_start,
    period_end = excluded.period_end, compare_start = excluded.compare_start, compare_end = excluded.compare_end,
    recommendations_open = excluded.recommendations_open, candidates = excluded.candidates;

  return jsonb_build_object('recommendations_open', open_count, 'candidates', jsonb_array_length(p_payload -> 'candidates'),
    'intents', jsonb_array_length(p_payload -> 'intents'));
end;
$$;

revoke all on function public.seo_engine_inputs(uuid, text, date, date, date, date), public.seo_audit_inputs(uuid),
  public.seo_store_insights(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.seo_engine_inputs(uuid, text, date, date, date, date), public.seo_audit_inputs(uuid),
  public.seo_store_insights(uuid, jsonb) to service_role;
