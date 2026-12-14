-- M7 (part 2): monitoring engine inputs and investigation evidence (service_role: raw page URLs), member reads
-- (security invoker under RLS, display columns only), and seo_task_create with performance-event tasks.
--
-- Metric rules as M5: clicks and impressions are sums, CTR = clicks / impressions, average position is weighted by
-- impressions. A day that was not fetched is unavailable, never zero.

-- ---------------------------------------------------------------------------
-- Engine inputs
-- ---------------------------------------------------------------------------

-- Everything one evaluation needs for the 56 final days ending at p_end (web search): property totals and coverage per
-- day, query and page coverage (with truncation), and daily rows of the subjects: monitored keywords, monitored pages,
-- and the 20 pages and 20 queries with the most clicks (then impressions) in those 56 days.
create function public.seo_monitoring_inputs(p_project_id uuid, p_end date)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  first_day date := p_end - 55;
begin
  return jsonb_build_object(
    'settings', (select jsonb_build_object('enabled', s.enabled, 'frequency', s.frequency, 'thresholds', s.thresholds)
      from public.seo_monitoring_settings as s where s.project_id = p_project_id),
    'site', coalesce((select jsonb_agg(jsonb_build_object('date', d.day, 'fetched', f.date is not null,
        'clicks', case when f.date is not null then coalesce(t.clicks, 0) end,
        'impressions', case when f.date is not null then coalesce(t.impressions, 0) end, 'position', t.position) order by d.day)
      from (select g::date as day from generate_series(first_day, p_end, interval '1 day') as g) as d
      left join public.gsc_fetched_days as f on f.project_id = p_project_id and f.search_type = 'web' and f.dimension_set = 'date' and f.date = d.day
      left join public.gsc_daily_totals as t on t.project_id = p_project_id and t.search_type = 'web' and t.date = d.day), '[]'),
    'coverage', coalesce((select jsonb_object_agg(sets.dimension_set, sets.days) from (
        select f.dimension_set, jsonb_agg(jsonb_build_object('date', f.date, 'truncated', f.truncated) order by f.date) as days
        from public.gsc_fetched_days as f
        where f.project_id = p_project_id and f.search_type = 'web' and f.dimension_set in ('query', 'page')
          and f.date between first_day and p_end
        group by f.dimension_set) as sets), '{}'),
    'subjects', coalesce((
      with monitored_queries as (
        select k.keyword_hash as key, k.keyword as label from public.seo_saved_keywords as k where k.project_id = p_project_id
      ), monitored_pages as (
        select m.page_key as key from public.seo_monitored_pages as m where m.project_id = p_project_id
      ), top_queries as (
        select r.key_hash as key from public.gsc_dimension_daily as r
        where r.project_id = p_project_id and r.search_type = 'web' and r.dimension = 'query' and r.date between first_day and p_end
        group by r.key_hash order by sum(r.clicks) desc, sum(r.impressions) desc, r.key_hash limit 20
      ), top_pages as (
        select r.page_key_hash as key from public.gsc_dimension_daily as r
        where r.project_id = p_project_id and r.search_type = 'web' and r.dimension = 'page' and r.page_key_hash is not null
          and r.date between first_day and p_end
        group by r.page_key_hash order by sum(r.clicks) desc, sum(r.impressions) desc, r.page_key_hash limit 20
      ), subjects as (
        select 'query' as scope, key, true as monitored from monitored_queries
        union select 'query', key, false from top_queries where key not in (select key from monitored_queries)
        union select 'page', key, true from monitored_pages
        union select 'page', key, false from top_pages where key not in (select key from monitored_pages)
      )
      select jsonb_agg(jsonb_build_object('scope', s.scope, 'key', encode(s.key, 'hex'), 'monitored', s.monitored,
          'query', case when s.scope = 'query' then coalesce((select q.label from monitored_queries as q where q.key = s.key),
            (select r.key from public.gsc_dimension_daily as r where r.project_id = p_project_id and r.search_type = 'web'
             and r.dimension = 'query' and r.key_hash = s.key order by r.date desc limit 1)) end,
          'page', case when s.scope = 'page' then (select r.key from public.gsc_dimension_daily as r where r.project_id = p_project_id
            and r.search_type = 'web' and r.dimension = 'page' and r.page_key_hash = s.key order by r.date desc limit 1) end,
          'days', coalesce((select jsonb_agg(jsonb_build_object('date', a.date, 'clicks', a.clicks, 'impressions', a.impressions,
              'position', a.position) order by a.date)
            from (select r.date, sum(r.clicks)::bigint as clicks, sum(r.impressions)::bigint as impressions,
                    round(sum(r.position * r.impressions) filter (where r.position is not null and r.impressions > 0)
                      / nullif(sum(r.impressions) filter (where r.position is not null and r.impressions > 0), 0), 4) as position
                  from public.gsc_dimension_daily as r
                  where r.project_id = p_project_id and r.search_type = 'web' and r.date between first_day and p_end
                    and ((s.scope = 'query' and r.dimension = 'query' and r.key_hash = s.key)
                      or (s.scope = 'page' and r.dimension = 'page' and r.page_key_hash = s.key))
                  group by r.date) as a), '[]')))
      from subjects as s), '[]'));
end;
$$;

-- Contributors to a change between two equal periods (web search): up to p_limit rows that lost the most clicks
-- (then impressions) and up to p_limit that gained the most. p_group 'key' groups by the row key (query, page, country,
-- device), 'key2' by the page of query_page rows. Optional filters restrict to one page or one query.
create function seo_internal.delta_rows(p_project_id uuid, p_dimension text, p_group text, p_cs date, p_ce date, p_bs date, p_be date,
  p_page bytea, p_query bytea, p_limit integer)
returns jsonb
language sql
stable
set search_path = ''
as $$
  with rows as (
    select case when p_group = 'key2' then r.key2_hash else r.key_hash end as gk,
      case when p_group = 'key2' then r.key2_display else r.key_display end as label,
      r.page_key_hash, r.date, r.clicks, r.impressions, r.position
    from public.gsc_dimension_daily as r
    where r.project_id = p_project_id and r.search_type = 'web' and r.dimension = p_dimension
      and (r.date between p_bs and p_be or r.date between p_cs and p_ce)
      and (p_page is null or r.page_key_hash = p_page) and (p_query is null or r.key_hash = p_query)
  ), agg as (
    select gk, max(label) as label,
      case when p_dimension = 'page' or p_group = 'key2' then encode(page_key_hash, 'hex') end as page_key,
      coalesce(sum(clicks) filter (where date between p_cs and p_ce), 0) as c_clicks,
      coalesce(sum(clicks) filter (where date between p_bs and p_be), 0) as b_clicks,
      coalesce(sum(impressions) filter (where date between p_cs and p_ce), 0) as c_impressions,
      coalesce(sum(impressions) filter (where date between p_bs and p_be), 0) as b_impressions,
      round(sum(position * impressions) filter (where date between p_cs and p_ce and position is not null and impressions > 0)
        / nullif(sum(impressions) filter (where date between p_cs and p_ce and position is not null and impressions > 0), 0), 2) as c_position,
      round(sum(position * impressions) filter (where date between p_bs and p_be and position is not null and impressions > 0)
        / nullif(sum(impressions) filter (where date between p_bs and p_be and position is not null and impressions > 0), 0), 2) as b_position
    from rows group by gk, page_key_hash
  ), picked as (
    (select *, 'decline' as side from agg where c_clicks < b_clicks or (c_clicks = b_clicks and c_impressions < b_impressions)
     order by c_clicks - b_clicks, c_impressions - b_impressions, gk limit p_limit)
    union all
    (select *, 'improvement' from agg where c_clicks > b_clicks or (c_clicks = b_clicks and c_impressions > b_impressions)
     order by b_clicks - c_clicks, b_impressions - c_impressions, gk limit p_limit)
  )
  select coalesce(jsonb_agg(jsonb_build_object('side', side, 'label', label, 'key', encode(gk, 'hex'), 'page_key', page_key,
      'current', jsonb_build_object('clicks', c_clicks, 'impressions', c_impressions,
        'ctr', case when c_impressions > 0 then round(c_clicks::numeric / c_impressions, 6) end, 'position', c_position),
      'previous', jsonb_build_object('clicks', b_clicks, 'impressions', b_impressions,
        'ctr', case when b_impressions > 0 then round(b_clicks::numeric / b_impressions, 6) end, 'position', b_position))), '[]')
  from picked;
$$;
revoke all on function seo_internal.delta_rows(uuid, text, text, date, date, date, date, bytea, bytea, integer) from public, anon, authenticated;
grant execute on function seo_internal.delta_rows(uuid, text, text, date, date, date, date, bytea, bytea, integer) to service_role;

-- Investigation evidence for one detected change: contributors (pages, queries, devices, countries; within the page or
-- query for a page or query event), Google URL Inspection results and latest-audit findings of the affected pages, and
-- changes Asimply applied to the website (M6) from a week before the baseline to now. Display values only.
create function public.seo_event_investigation(p_project_id uuid, p_scope text, p_subject bytea, p_cs date, p_ce date, p_bs date, p_be date)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  pages jsonb;
  queries jsonb;
  page_keys bytea[];
  latest uuid := seo_internal.latest_run(p_project_id);
begin
  if p_scope = 'site' then
    pages := seo_internal.delta_rows(p_project_id, 'page', 'key', p_cs, p_ce, p_bs, p_be, null, null, 6);
    queries := seo_internal.delta_rows(p_project_id, 'query', 'key', p_cs, p_ce, p_bs, p_be, null, null, 6);
  elsif p_scope = 'page' then
    pages := '[]';
    queries := seo_internal.delta_rows(p_project_id, 'query_page', 'key', p_cs, p_ce, p_bs, p_be, p_subject, null, 8);
  else
    pages := seo_internal.delta_rows(p_project_id, 'query_page', 'key2', p_cs, p_ce, p_bs, p_be, null, p_subject, 6);
    queries := '[]';
  end if;
  page_keys := array(select decode(item ->> 'page_key', 'hex') from jsonb_array_elements(pages) as item
                     where item ->> 'side' = 'decline' and item ->> 'page_key' is not null limit 5)
    || case when p_scope = 'page' then array[p_subject] else '{}'::bytea[] end;
  return jsonb_build_object(
    'pages', pages,
    'queries', queries,
    'devices', case when p_scope = 'site' then seo_internal.delta_rows(p_project_id, 'device', 'key', p_cs, p_ce, p_bs, p_be, null, null, 5) end,
    'countries', case when p_scope = 'site' then seo_internal.delta_rows(p_project_id, 'country', 'key', p_cs, p_ce, p_bs, p_be, null, null, 4) end,
    'totals', jsonb_build_object('current', seo_internal.totals(p_project_id, 'web', p_cs, p_ce),
      'previous', seo_internal.totals(p_project_id, 'web', p_bs, p_be)),
    'inspections', coalesce((select jsonb_agg(jsonb_build_object('page_key', encode(i.page_key, 'hex'), 'page', i.page_url_display,
        'verdict', i.verdict, 'coverage_state', i.coverage_state, 'indexing_state', i.indexing_state, 'robots_txt_state', i.robots_txt_state,
        'page_fetch_state', i.page_fetch_state, 'last_crawl_time', i.last_crawl_time, 'canonical_match', i.canonical_match,
        'inspected_at', i.inspected_at) order by i.inspected_at desc)
      from public.gsc_url_inspections as i where i.project_id = p_project_id and i.page_key = any (page_keys)), '[]'),
    'findings', coalesce((select jsonb_agg(item order by rank, title) from (
        select jsonb_build_object('id', f.id, 'run_id', f.run_id, 'rule_id', f.rule_id, 'severity', f.severity, 'category', f.category,
          'title', f.title, 'page', page.url_display, 'page_key', encode(page.url_key_hash, 'hex')) as item,
          case f.severity when 'critical' then 0 when 'high' then 1 when 'medium' then 2 else 3 end as rank, f.title
        from public.analysis_findings as f join public.analysis_pages as page on page.id = f.page_id
        where f.run_id = latest and page.url_key_hash = any (page_keys)
        order by rank, f.title limit 10) as found), '[]'),
    'audit', (select jsonb_build_object('run_id', run.id, 'finished_at', run.finished_at, 'scope', run.scope)
      from public.analysis_runs as run where run.id = latest),
    'website_changes', coalesce((select jsonb_agg(jsonb_build_object('task_id', t.id, 'title', t.title, 'action_type', t.action_type,
        'event', e.event, 'page', t.page_display, 'page_key', encode(t.page_key, 'hex'), 'at', e.created_at) order by e.created_at desc)
      from public.seo_task_events as e join public.seo_tasks as t on t.id = e.task_id
      where e.project_id = p_project_id and e.event in ('applied', 'rolled_back')
        and e.created_at >= (p_bs - 7)::timestamptz
        and (p_scope = 'site' or t.page_key = any (page_keys))), '[]'),
    'coverage', jsonb_build_object(
      'query', seo_internal.coverage(p_project_id, 'web', 'query', p_bs, p_ce),
      'page', seo_internal.coverage(p_project_id, 'web', 'page', p_bs, p_ce),
      'query_page', seo_internal.coverage(p_project_id, 'web', 'query_page', p_bs, p_ce)));
end;
$$;

revoke all on function public.seo_monitoring_inputs(uuid, date), public.seo_event_investigation(uuid, text, bytea, date, date, date, date)
  from public, anon, authenticated;
grant execute on function public.seo_monitoring_inputs(uuid, date), public.seo_event_investigation(uuid, text, bytea, date, date, date, date)
  to service_role;

-- The browser-safe facts of one event for the AI explanation (service_role; display values only).
create function public.seo_event_ai_evidence(p_project_id uuid, p_event_id uuid)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object('id', e.id, 'scope', e.scope, 'metric', e.metric, 'direction', e.direction, 'query', e.subject_query,
    'page', e.subject_page_display, 'page_key', encode(e.subject_key, 'hex'), 'severity', e.severity, 'severity_basis', e.severity_basis,
    'persistence', e.persistence, 'status', e.status, 'condition', e.condition, 'current_start', e.current_start, 'current_end', e.current_end,
    'baseline_start', e.baseline_start, 'baseline_end', e.baseline_end, 'previous_value', e.previous_value, 'current_value', e.current_value,
    'absolute_change', e.absolute_change, 'relative_change', e.relative_change, 'days_consistent', e.days_consistent,
    'data_as_of', e.data_as_of, 'first_detected_at', e.first_detected_at, 'evidence', e.evidence_display)
  from public.seo_performance_events as e where e.id = p_event_id and e.project_id = p_project_id;
$$;
revoke all on function public.seo_event_ai_evidence(uuid, uuid) from public, anon, authenticated;
grant execute on function public.seo_event_ai_evidence(uuid, uuid) to service_role;

-- ---------------------------------------------------------------------------
-- Member reads (security invoker under RLS; another tenant's project answers not_found)
-- ---------------------------------------------------------------------------

-- A page key's masked address from collected data: a Search Console page row, else the latest audit.
create function seo_internal.page_display(p_project_id uuid, p_key bytea)
returns text
language sql
stable
set search_path = ''
as $$
  select coalesce(
    (select r.key_display from public.gsc_dimension_daily as r where r.project_id = p_project_id and r.dimension = 'page'
       and r.page_key_hash = p_key order by r.date desc limit 1),
    (select page.url_display from public.analysis_pages as page where page.run_id = seo_internal.latest_run(p_project_id)
       and page.url_key_hash = p_key limit 1));
$$;
revoke all on function seo_internal.page_display(uuid, bytea) from public, anon;
grant execute on function seo_internal.page_display(uuid, bytea) to authenticated, service_role;

create function public.seo_monitoring_status(p_project_id uuid)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  settings record;
  connection record;
  last_day date;
  expected date := ((now() at time zone 'America/Los_Angeles')::date - 3);
  last_success timestamptz;
  last_scheduled timestamptz;
begin
  if not seo_internal.project_ok(p_project_id) then
    return jsonb_build_object('status', 'not_found');
  end if;
  -- Granted columns only (members cannot read updated_by or any credential column).
  select s.project_id, s.enabled, s.frequency, s.thresholds, s.updated_at into settings
  from public.seo_monitoring_settings as s where s.project_id = p_project_id;
  select g.id, g.status, g.last_sync_at, g.last_error_code into connection
  from public.gsc_connections as g where g.project_id = p_project_id;
  select max(f.date) into last_day from public.gsc_fetched_days as f
  where f.project_id = p_project_id and f.search_type = 'web' and f.dimension_set = 'date';
  select max(r.created_at) filter (where r.status = 'succeeded'), max(r.created_at) filter (where r.trigger = 'scheduled')
  into last_success, last_scheduled from public.gsc_sync_runs as r where r.project_id = p_project_id;
  return jsonb_build_object('status', 'ok',
    'settings', jsonb_build_object('enabled', coalesce(settings.enabled, true), 'frequency', coalesce(settings.frequency, 'daily'),
      'thresholds', coalesce(settings.thresholds, '{}'), 'updated_at', settings.updated_at, 'is_default', settings.project_id is null),
    'connection', case when connection.id is not null then jsonb_build_object('status', connection.status,
      'last_sync_at', connection.last_sync_at, 'last_error_code', connection.last_error_code) end,
    'freshness', jsonb_build_object('last_final_day', last_day, 'expected_final_day', expected,
      'lag_days', case when last_day is not null then expected - last_day end,
      'state', case when last_day is null then 'none' when expected - last_day <= 2 then 'current' else 'delayed' end),
    'schedule', jsonb_build_object(
      'active', coalesce(settings.enabled, true) and connection.status = 'active',
      'last_success_at', last_success, 'last_scheduled_at', last_scheduled,
      'next_due_at', case when coalesce(settings.enabled, true) and connection.status = 'active' then
        greatest(coalesce(last_success, '-infinity'::timestamptz), coalesce(last_scheduled, '-infinity'::timestamptz))
          + seo_internal.schedule_interval(coalesce(settings.frequency, 'daily')) end,
      'latest_run', (select jsonb_build_object('trigger', r.trigger, 'status', r.status, 'created_at', r.created_at,
          'finished_at', r.finished_at, 'error_code', r.error_code)
        from public.gsc_sync_runs as r where r.project_id = p_project_id order by r.created_at desc limit 1),
      'recent_scheduled', coalesce((select jsonb_agg(jsonb_build_object('status', r.status, 'created_at', r.created_at,
          'finished_at', r.finished_at, 'error_code', r.error_code, 'rows_written', r.rows_written) order by r.created_at desc)
        from (select r.status, r.created_at, r.finished_at, r.error_code, r.rows_written from public.gsc_sync_runs as r where r.project_id = p_project_id and r.trigger = 'scheduled'
              order by r.created_at desc limit 5) as r), '[]')),
    'evaluation', (select jsonb_build_object('rule_version', s.rule_version, 'evaluated_at', s.evaluated_at, 'outcome', s.outcome,
        'detail', s.detail, 'data_through', s.data_through, 'current_start', s.current_start, 'current_end', s.current_end,
        'baseline_start', s.baseline_start, 'baseline_end', s.baseline_end, 'subjects_evaluated', s.subjects_evaluated,
        'events_opened', s.events_opened, 'events_updated', s.events_updated, 'events_cleared', s.events_cleared, 'thresholds', s.thresholds)
      from public.seo_monitoring_state as s where s.project_id = p_project_id),
    'alerts', (select jsonb_build_object('new', count(*) filter (where e.status = 'new'),
        'investigating', count(*) filter (where e.status = 'investigating'),
        'open_high', count(*) filter (where e.status in ('new', 'investigating') and e.severity = 'high'),
        'active', count(*) filter (where e.condition = 'active' and e.status in ('new', 'investigating')))
      from public.seo_performance_events as e where e.project_id = p_project_id));
end;
$$;

-- One event as members see it (granted columns only: no raw page URL, no raw evidence).
create function seo_internal.event_item(p_event_id uuid)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object('id', e.id, 'scope', e.scope, 'metric', e.metric, 'direction', e.direction,
    'subject_key', encode(e.subject_key, 'hex'), 'query', e.subject_query, 'page', e.subject_page_display,
    'monitored', e.monitored, 'severity', e.severity, 'severity_basis', e.severity_basis, 'status', e.status,
    'condition', e.condition, 'persistence', e.persistence, 'current_start', e.current_start,
    'current_end', e.current_end, 'baseline_start', e.baseline_start, 'baseline_end', e.baseline_end,
    'previous_value', e.previous_value, 'current_value', e.current_value, 'absolute_change', e.absolute_change,
    'relative_change', e.relative_change, 'days_consistent', e.days_consistent, 'data_as_of', e.data_as_of,
    'occurrences', e.occurrences, 'rule_version', e.rule_version, 'first_detected_at', e.first_detected_at,
    'last_detected_at', e.last_detected_at, 'cleared_at', e.cleared_at, 'status_changed_at', e.status_changed_at)
  from public.seo_performance_events as e where e.id = p_event_id;
$$;

-- Events, newest first. Filters: status (default new and investigating), severity, scope, direction, condition.
create function public.seo_events(p_project_id uuid, p_filters jsonb default '{}', p_cursor text default null, p_limit integer default null)
returns jsonb
language plpgsql
stable
set search_path = ''
set plan_cache_mode = force_custom_plan
as $$
declare
  filters jsonb := audit_internal.filters(p_filters, array['status', 'severity', 'scope', 'direction', 'condition']);
  statuses text[] := coalesce(audit_internal.text_list(filters, 'status', array['new', 'investigating', 'resolved', 'ignored']),
    array['new', 'investigating']);
  severities text[] := audit_internal.text_list(filters, 'severity', array['high', 'medium', 'low']);
  scopes text[] := audit_internal.text_list(filters, 'scope', array['site', 'page', 'query']);
  directions text[] := audit_internal.text_list(filters, 'direction', array['decline', 'improvement']);
  conditions text[] := audit_internal.text_list(filters, 'condition', array['active', 'cleared']);
  page_size integer := audit_internal.page_limit(p_limit);
  binding text;
  anchor text;
  rows_json jsonb;
begin
  if not seo_internal.project_ok(p_project_id) then
    return jsonb_build_object('status', 'not_found');
  end if;
  binding := audit_internal.binding(array['seo_events', p_project_id::text, array_to_string(statuses, ','),
    array_to_string(severities, ','), array_to_string(scopes, ','), array_to_string(directions, ','), array_to_string(conditions, ',')]);
  anchor := audit_internal.cursor_anchor(p_cursor, 'seo_events', binding);
  select coalesce(jsonb_agg(jsonb_build_object('k1', -extract(epoch from e.last_detected_at), 'k2', e.id::text, 'a', e.id::text,
      'item', seo_internal.event_item(e.id))), '[]')
  into rows_json
  from public.seo_performance_events as e
  where e.project_id = p_project_id and e.status = any (statuses)
    and (severities is null or e.severity = any (severities)) and (scopes is null or e.scope = any (scopes))
    and (directions is null or e.direction = any (directions)) and (conditions is null or e.condition = any (conditions));
  return jsonb_build_object('status', 'ok',
    'counts', (select jsonb_build_object('new', count(*) filter (where e.status = 'new'),
        'investigating', count(*) filter (where e.status = 'investigating'), 'resolved', count(*) filter (where e.status = 'resolved'),
        'ignored', count(*) filter (where e.status = 'ignored'))
      from public.seo_performance_events as e where e.project_id = p_project_id))
    || seo_internal.page_of(rows_json, anchor, page_size, 'seo_events', binding);
end;
$$;

-- One event with its masked evidence and its history (who acted: Asimply, you or a team member).
create function public.seo_event(p_project_id uuid, p_event_id uuid)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  event record;
begin
  if not seo_internal.project_ok(p_project_id) then
    return jsonb_build_object('status', 'not_found');
  end if;
  select e.id, e.evidence_display into event from public.seo_performance_events as e where e.id = p_event_id and e.project_id = p_project_id;
  if event.id is null then
    return jsonb_build_object('status', 'not_found');
  end if;
  return jsonb_build_object('status', 'ok', 'event', seo_internal.event_item(event.id) || jsonb_build_object('evidence', event.evidence_display),
    'history', coalesce((select jsonb_agg(jsonb_build_object('id', h.id, 'kind', h.kind, 'from_status', h.from_status,
        'to_status', h.to_status, 'note', h.note, 'task_id', h.task_id, 'created_at', h.created_at,
        'actor', case when h.actor_is_asimply then 'asimply'
          when h.actor_hash = sha256(convert_to(coalesce(auth.jwt() ->> 'sub', ''), 'UTF8')) then 'you' else 'member' end) order by h.id)
      from public.seo_performance_event_history as h where h.event_id = event.id), '[]'));
end;
$$;

-- Monitored keywords (every saved keyword, with topic group and target page) and monitored pages, with Search Console
-- metrics for the range and the comparison range. The keyword's top landing page in the range is the page with the most
-- clicks (then impressions) for that query.
create function public.seo_monitored(p_project_id uuid, p_start date, p_end date, p_compare_start date default null,
  p_compare_end date default null)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
begin
  perform seo_internal.check_ranges(p_start, p_end, p_compare_start, p_compare_end);
  if not seo_internal.project_ok(p_project_id) then
    return jsonb_build_object('status', 'not_found');
  end if;
  return jsonb_build_object('status', 'ok',
    'coverage', jsonb_build_object('query', seo_internal.coverage(p_project_id, 'web', 'query', p_start, p_end),
      'page', seo_internal.coverage(p_project_id, 'web', 'page', p_start, p_end)),
    'keywords', coalesce((
      with cur as (select * from seo_internal.dimension_agg(p_project_id, 'web', 'query', p_start, p_end)),
      prev as (select * from seo_internal.dimension_agg(p_project_id, 'web', 'query', p_compare_start, p_compare_end) where p_compare_start is not null)
      select jsonb_agg(jsonb_build_object('id', k.id, 'keyword', k.keyword, 'key_hash', encode(k.keyword_hash, 'hex'), 'source', k.source,
          'tags', to_jsonb(k.tags), 'topic_group', k.topic_group, 'target_page_key', encode(k.target_page_key, 'hex'),
          'target_page', case when k.target_page_key is not null then seo_internal.page_display(p_project_id, k.target_page_key) end,
          'current', case when cur.key_hash is not null then seo_internal.metrics(cur.clicks, cur.impressions, cur.avg_position) end,
          'previous', case when prev.key_hash is not null then seo_internal.metrics(prev.clicks, prev.impressions, prev.avg_position) end,
          'top_page', (select jsonb_build_object('page', max(r.key2_display), 'page_key', encode(r.page_key_hash, 'hex'),
                'clicks', sum(r.clicks), 'impressions', sum(r.impressions))
              from public.gsc_dimension_daily as r
              where r.project_id = p_project_id and r.search_type = 'web' and r.dimension = 'query_page' and r.key_hash = k.keyword_hash
                and r.date between p_start and p_end and r.page_key_hash is not null
              group by r.page_key_hash order by sum(r.clicks) desc, sum(r.impressions) desc, r.page_key_hash limit 1),
          'alerts', (select count(*) from public.seo_performance_events as e where e.project_id = p_project_id and e.scope = 'query'
              and e.subject_key = k.keyword_hash and e.status in ('new', 'investigating')))
        order by k.topic_group nulls last, k.keyword)
      from public.seo_saved_keywords as k
      left join cur on cur.key_hash = k.keyword_hash
      left join prev on prev.key_hash = k.keyword_hash
      where k.project_id = p_project_id), '[]'),
    'groups', coalesce((select jsonb_agg(distinct k.topic_group order by k.topic_group) from public.seo_saved_keywords as k
      where k.project_id = p_project_id and k.topic_group is not null), '[]'),
    'pages', coalesce((
      with cur as (select page_key_hash, sum(clicks) as clicks, sum(impressions) as impressions,
          round(sum(position * impressions) filter (where position is not null and impressions > 0)
            / nullif(sum(impressions) filter (where position is not null and impressions > 0), 0), 2) as position
        from public.gsc_dimension_daily where project_id = p_project_id and search_type = 'web' and dimension = 'page'
          and date between p_start and p_end group by page_key_hash),
      prev as (select page_key_hash, sum(clicks) as clicks, sum(impressions) as impressions,
          round(sum(position * impressions) filter (where position is not null and impressions > 0)
            / nullif(sum(impressions) filter (where position is not null and impressions > 0), 0), 2) as position
        from public.gsc_dimension_daily where p_compare_start is not null and project_id = p_project_id and search_type = 'web'
          and dimension = 'page' and date between p_compare_start and p_compare_end group by page_key_hash)
      select jsonb_agg(jsonb_build_object('id', m.id, 'page_key', encode(m.page_key, 'hex'),
          'page', seo_internal.page_display(p_project_id, m.page_key), 'created_at', m.created_at,
          'current', case when cur.page_key_hash is not null then seo_internal.metrics(cur.clicks::bigint, cur.impressions::bigint, cur.position) end,
          'previous', case when prev.page_key_hash is not null then seo_internal.metrics(prev.clicks::bigint, prev.impressions::bigint, prev.position) end,
          'alerts', (select count(*) from public.seo_performance_events as e where e.project_id = p_project_id and e.scope = 'page'
              and e.subject_key = m.page_key and e.status in ('new', 'investigating')))
        order by m.created_at)
      from public.seo_monitored_pages as m
      left join cur on cur.page_key_hash = m.page_key
      left join prev on prev.page_key_hash = m.page_key
      where m.project_id = p_project_id), '[]'));
end;
$$;

revoke all on function seo_internal.event_item(uuid) from public, anon;
grant execute on function seo_internal.event_item(uuid) to authenticated, service_role;
revoke all on function public.seo_monitoring_status(uuid), public.seo_events(uuid, jsonb, text, integer), public.seo_event(uuid, uuid),
  public.seo_monitored(uuid, date, date, date, date) from public, anon, authenticated;
grant execute on function public.seo_monitoring_status(uuid), public.seo_events(uuid, jsonb, text, integer), public.seo_event(uuid, uuid),
  public.seo_monitored(uuid, date, date, date, date) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Action Plan: performance-event tasks are deduplicated like the other sourced tasks (body as 20261221090100)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.seo_task_create(p_project_id uuid, p_task jsonb, p_actor text)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path TO ''
AS $function$
declare
  org uuid;
  new_id uuid;
  existing uuid;
  action_kind text := p_task ->> 'action_type';
  page bytea := case when p_task ->> 'page_key' ~ '^[0-9a-f]{64}$' then decode(p_task ->> 'page_key', 'hex') end;
begin
  select organization_id into org from public.projects where id = p_project_id;
  if org is null then
    raise exception 'project not found' using errcode = 'P0002';
  end if;
  if action_kind is not null and (page is null or coalesce(p_task ->> 'target_url', '') !~ '^https?://') then
    raise exception 'an executable task needs a page' using errcode = '22023';
  end if;
  select id into existing from public.seo_tasks where project_id = p_project_id and source = p_task ->> 'source'
    and source_ref = p_task ->> 'source_ref'
    and source in ('recommendation', 'suggestion', 'ai_plan', 'audit_finding', 'performance_event') and status <> 'rejected';
  if existing is null and action_kind is not null then
    select id into existing from public.seo_tasks where project_id = p_project_id and page_key = page and action_type = action_kind
      and status not in ('verified', 'rejected', 'rolled_back');
  end if;
  if existing is not null then
    return jsonb_build_object('id', existing, 'created', false);
  end if;
  insert into public.seo_tasks (project_id, organization_id, source, source_ref, title, action, rationale, evidence, page_display,
    page_key, priority, effort, horizon, dependencies, expected_outcome, verification_method, action_type, created_by, updated_by)
  values (p_project_id, org, p_task ->> 'source', p_task ->> 'source_ref', p_task ->> 'title', p_task ->> 'action',
    p_task ->> 'rationale', coalesce(p_task -> 'evidence', '[]'), p_task ->> 'page_display', page,
    p_task ->> 'priority', p_task ->> 'effort', coalesce(p_task ->> 'horizon', 'week'),
    coalesce(array(select jsonb_array_elements_text(coalesce(p_task -> 'dependencies', '[]'))), '{}'),
    p_task ->> 'expected_outcome', p_task ->> 'verification_method', action_kind, p_actor, p_actor)
  returning id into new_id;
  if action_kind is not null then
    insert into public.seo_task_executions (task_id, project_id, organization_id, action_type, field, target_url, proposed_value)
    values (new_id, p_project_id, org, action_kind, case action_kind when 'set_seo_title' then 'title' else 'description' end,
      p_task ->> 'target_url', nullif(left(p_task ->> 'draft_value', 2000), ''));
  end if;
  insert into public.seo_task_events (task_id, project_id, organization_id, event, to_status, actor, details)
  values (new_id, p_project_id, org, 'created', 'suggested', p_actor,
    case when action_kind is not null then jsonb_build_object('action_type', action_kind) end);
  return jsonb_build_object('id', new_id, 'created', true);
end;
$function$;
