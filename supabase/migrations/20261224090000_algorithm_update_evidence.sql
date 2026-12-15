-- M8 (part 2): corrected and wider evidence for the impact engine (impact-v2). No table change.
--
-- * Audit findings: "new" was every fingerprint missing from the earlier audit, whatever its scope or coverage, so a
--   homepage audit followed by a full-site audit made every other page's findings look new. The comparison is now
--   public.audit_compare (M4.8): audits of the same scope, one finished before the rollout and one after its start, and a
--   finding is new only when the earlier audit could have found it. What could not be compared is counted, not hidden.
--   Findings carry their fingerprint, which is the same in every later audit (a finding id is not).
-- * Pages and queries: also the largest impression changes and the largest position changes, not only clicks.
-- * Site sections: page totals by first path segment.
-- * Audit and change times are compared with the rollout's Pacific days, like Search Console data.

-- Rows of one dimension for the impact tables: the largest click changes on each side, the largest impression changes
-- and the largest position changes of rows with at least 100 impressions in both windows. Click changes come first.
create function seo_internal.impact_rows(p_project_id uuid, p_dimension text, p_cs date, p_ce date, p_bs date, p_be date)
returns jsonb
language sql
stable
set search_path = ''
as $$
  with rows as (
    select item, item ->> 'side' as side, item ->> 'key' as key,
      (item #>> '{current,clicks}')::bigint - (item #>> '{previous,clicks}')::bigint as clicks,
      (item #>> '{current,impressions}')::bigint - (item #>> '{previous,impressions}')::bigint as impressions,
      case when least((item #>> '{current,impressions}')::bigint, (item #>> '{previous,impressions}')::bigint) >= 100
        then (item #>> '{current,position}')::numeric - (item #>> '{previous,position}')::numeric end as position
    from jsonb_array_elements(seo_internal.delta_rows(p_project_id, p_dimension, 'key', p_cs, p_ce, p_bs, p_be, null, null, 500)) as item
  ), ranked as (
    select rows.*,
      row_number() over (partition by side order by abs(clicks) desc, abs(impressions) desc, key) as by_clicks,
      row_number() over (order by impressions, key) as impressions_down,
      row_number() over (order by impressions desc, key) as impressions_up,
      row_number() over (order by position desc nulls last, key) as position_worse,
      row_number() over (order by position nulls last, key) as position_better
    from rows
  )
  select coalesce(jsonb_agg(item order by by_clicks, side, key), '[]') from ranked
  where by_clicks <= 15 or (impressions_down <= 10 and impressions < 0) or (impressions_up <= 10 and impressions > 0)
    or (position_worse <= 5 and position > 0) or (position_better <= 5 and position < 0);
$$;

-- Page totals by first path segment ("/blog/"); pages directly under the root are one group. Empty with one section.
create function seo_internal.impact_sections(p_project_id uuid, p_cs date, p_ce date, p_bs date, p_be date)
returns jsonb
language sql
stable
set search_path = ''
as $$
  with rows as (
    select substring(regexp_replace(r.key_display, '^https?://[^/?#]+', '') from '^(/[^/?#]+/)[^?#]') as section,
      r.date between p_cs and p_ce as is_current, r.clicks, r.impressions, r.position
    from public.gsc_dimension_daily as r
    where r.project_id = p_project_id and r.search_type = 'web' and r.dimension = 'page'
      and (r.date between p_bs and p_be or r.date between p_cs and p_ce)
  ), agg as (
    select coalesce(section, 'Top-level pages') as label,
      coalesce(sum(clicks) filter (where is_current), 0)::bigint as c_clicks, coalesce(sum(clicks) filter (where not is_current), 0)::bigint as b_clicks,
      coalesce(sum(impressions) filter (where is_current), 0)::bigint as c_impressions,
      coalesce(sum(impressions) filter (where not is_current), 0)::bigint as b_impressions,
      round(sum(position * impressions) filter (where is_current and position is not null and impressions > 0)
        / nullif(sum(impressions) filter (where is_current and position is not null and impressions > 0), 0), 2) as c_position,
      round(sum(position * impressions) filter (where not is_current and position is not null and impressions > 0)
        / nullif(sum(impressions) filter (where not is_current and position is not null and impressions > 0), 0), 2) as b_position
    from rows group by 1
  ), top as (
    select * from agg order by abs(c_clicks - b_clicks) desc, abs(c_impressions - b_impressions) desc, label limit 12
  )
  select case when (select count(*) from agg) < 2 then '[]'::jsonb else coalesce(jsonb_agg(jsonb_build_object(
      'side', case when c_clicks < b_clicks or (c_clicks = b_clicks and c_impressions < b_impressions) then 'decline' else 'improvement' end,
      'label', label, 'key', null, 'page_key', null, 'current', seo_internal.metrics(c_clicks, c_impressions, c_position),
      'previous', seo_internal.metrics(b_clicks, b_impressions, b_position))
    order by abs(c_clicks - b_clicks) desc, abs(c_impressions - b_impressions) desc, label), '[]') end
  from top;
$$;

-- Findings of the latest audit that are new since the last audit of the same scope before the rollout (audit_compare).
-- new_findings is null when there is no such pair; not_comparable counts findings the earlier audit could not confirm
-- as absent, which are therefore not called new.
create function seo_internal.impact_audit(p_project_id uuid, p_rollout_start date)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  starts timestamptz := p_rollout_start::timestamp at time zone 'America/Los_Angeles';
  latest public.analysis_runs%rowtype;
  earlier public.analysis_runs%rowtype;
  compared jsonb;
begin
  select run.* into latest from public.analysis_runs as run
  where run.id = seo_internal.latest_run(p_project_id);
  if latest.id is not null and latest.finished_at >= starts then
    select run.* into earlier from public.analysis_runs as run
    where run.project_id = p_project_id and run.status = 'succeeded' and run.scope = latest.scope and run.finished_at < starts
    order by run.finished_at desc limit 1;
  end if;
  if earlier.id is not null then
    compared := public.audit_compare(p_project_id, earlier.id, latest.id, '{"class": ["new"], "source": "website"}', null, 25, 'severity');
  end if;
  return jsonb_build_object(
    'latest', case when latest.id is not null then jsonb_build_object('run_id', latest.id, 'finished_at', latest.finished_at, 'scope', latest.scope) end,
    'before', case when earlier.id is not null then jsonb_build_object('run_id', earlier.id, 'finished_at', earlier.finished_at, 'scope', earlier.scope) end,
    'new_total', case when compared ->> 'status' = 'ok' then (compared ->> 'total')::integer end,
    'not_comparable', case when compared ->> 'status' = 'ok' then coalesce((compared #>> '{counts,matched_by_class,not_comparable_new}')::integer, 0) end,
    'new_findings', case when compared ->> 'status' = 'ok' then coalesce((
      select jsonb_agg(jsonb_build_object('id', found ->> 'finding_id', 'fingerprint', found ->> 'fingerprint', 'run_id', latest.id,
          'rule_id', found ->> 'rule_id', 'severity', found ->> 'severity', 'category', found ->> 'category', 'title', found ->> 'title',
          'page', page.url_display, 'page_key', encode(page.url_key_hash, 'hex')) order by n)
      from jsonb_array_elements(compared -> 'items') with ordinality as item(found, n)
      left join public.analysis_pages as page on page.id = (found ->> 'page_id')::uuid), '[]') end);
end;
$$;

revoke all on function seo_internal.impact_rows(uuid, text, date, date, date, date), seo_internal.impact_sections(uuid, date, date, date, date),
  seo_internal.impact_audit(uuid, date) from public, anon, authenticated;
grant execute on function seo_internal.impact_rows(uuid, text, date, date, date, date), seo_internal.impact_sections(uuid, date, date, date, date),
  seo_internal.impact_audit(uuid, date) to service_role;

-- Same signature and grants as 20261223090000. Landing-page changes carry clicks; the engine applies the volume minimum.
create or replace function public.seo_update_impact_evidence(p_project_id uuid, p_cs date, p_ce date, p_bs date, p_be date, p_rollout_start date)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  pages jsonb := seo_internal.impact_rows(p_project_id, 'page', p_cs, p_ce, p_bs, p_be);
  declining bytea[];
  audit jsonb := seo_internal.impact_audit(p_project_id, p_rollout_start);
begin
  declining := array(select decode(item ->> 'page_key', 'hex') from jsonb_array_elements(pages) with ordinality as entry(item, n)
                     where item ->> 'side' = 'decline' and item ->> 'page_key' is not null order by n limit 10);
  return jsonb_build_object(
    'pages', pages,
    'queries', seo_internal.impact_rows(p_project_id, 'query', p_cs, p_ce, p_bs, p_be),
    'devices', seo_internal.delta_rows(p_project_id, 'device', 'key', p_cs, p_ce, p_bs, p_be, null, null, 5),
    'countries', seo_internal.delta_rows(p_project_id, 'country', 'key', p_cs, p_ce, p_bs, p_be, null, null, 6),
    'sections', seo_internal.impact_sections(p_project_id, p_cs, p_ce, p_bs, p_be),
    'coverage', jsonb_build_object(
      'query', seo_internal.coverage(p_project_id, 'web', 'query', p_bs, p_ce),
      'page', seo_internal.coverage(p_project_id, 'web', 'page', p_bs, p_ce),
      'query_page', seo_internal.coverage(p_project_id, 'web', 'query_page', p_bs, p_ce)),
    -- Clicks of every returned query row: Google omits rare queries, so this is below the property total.
    'query_clicks', (select jsonb_build_object(
        'previous', coalesce(sum(r.clicks) filter (where r.date between p_bs and p_be), 0),
        'current', coalesce(sum(r.clicks) filter (where r.date between p_cs and p_ce), 0))
      from public.gsc_dimension_daily as r where r.project_id = p_project_id and r.search_type = 'web' and r.dimension = 'query'
        and (r.date between p_bs and p_be or r.date between p_cs and p_ce)),
    'keywords', coalesce((select jsonb_agg(jsonb_build_object('keyword', k.keyword, 'key', encode(k.keyword_hash, 'hex'),
        'topic_group', k.topic_group,
        'current', (select seo_internal.metrics(coalesce(sum(r.clicks), 0)::bigint, coalesce(sum(r.impressions), 0)::bigint,
            round(sum(r.position * r.impressions) filter (where r.position is not null and r.impressions > 0)
              / nullif(sum(r.impressions) filter (where r.position is not null and r.impressions > 0), 0), 2))
          from public.gsc_dimension_daily as r where r.project_id = p_project_id and r.search_type = 'web' and r.dimension = 'query'
            and r.key_hash = k.keyword_hash and r.date between p_cs and p_ce),
        'previous', (select seo_internal.metrics(coalesce(sum(r.clicks), 0)::bigint, coalesce(sum(r.impressions), 0)::bigint,
            round(sum(r.position * r.impressions) filter (where r.position is not null and r.impressions > 0)
              / nullif(sum(r.impressions) filter (where r.position is not null and r.impressions > 0), 0), 2))
          from public.gsc_dimension_daily as r where r.project_id = p_project_id and r.search_type = 'web' and r.dimension = 'query'
            and r.key_hash = k.keyword_hash and r.date between p_bs and p_be)) order by k.keyword)
      from (select * from public.seo_saved_keywords where project_id = p_project_id order by keyword limit 50) as k), '[]'),
    'landing_changes', coalesce((
      with main as (
        select r.key_hash, max(r.key_display) as query from public.gsc_dimension_daily as r
        where r.project_id = p_project_id and r.search_type = 'web' and r.dimension = 'query' and r.date between p_bs and p_be
        group by r.key_hash order by sum(r.clicks) desc, sum(r.impressions) desc, r.key_hash limit 15
      ), top as (
        select m.key_hash, m.query, w.window_name,
          (select jsonb_build_object('page', max(r.key2_display), 'page_key', encode(r.page_key_hash, 'hex'), 'clicks', sum(r.clicks))
           from public.gsc_dimension_daily as r
           where r.project_id = p_project_id and r.search_type = 'web' and r.dimension = 'query_page' and r.key_hash = m.key_hash
             and r.page_key_hash is not null
             and r.date between case when w.window_name = 'before' then p_bs else p_cs end and case when w.window_name = 'before' then p_be else p_ce end
           group by r.page_key_hash order by sum(r.clicks) desc, sum(r.impressions) desc, r.page_key_hash limit 1) as page
        from main as m cross join (values ('before'), ('after')) as w(window_name)
      )
      select jsonb_agg(jsonb_build_object('query', b.query, 'key', encode(b.key_hash, 'hex'), 'before', b.page, 'after', a.page))
      from top as b join top as a on a.key_hash = b.key_hash and a.window_name = 'after'
      where b.window_name = 'before' and b.page is not null and a.page is not null and b.page ->> 'page_key' <> a.page ->> 'page_key'), '[]'),
    'breadth', (
      with q as (
        select r.key_hash, coalesce(sum(r.impressions) filter (where r.date between p_bs and p_be), 0) as b,
          coalesce(sum(r.impressions) filter (where r.date between p_cs and p_ce), 0) as c
        from public.gsc_dimension_daily as r
        where r.project_id = p_project_id and r.search_type = 'web' and r.dimension = 'query'
          and (r.date between p_bs and p_be or r.date between p_cs and p_ce)
        group by r.key_hash
      )
      select jsonb_build_object('queries', count(*) filter (where b >= 10), 'down', count(*) filter (where b >= 10 and c < b * 0.75),
        'up', count(*) filter (where b >= 10 and c > b * 1.25)) from q),
    'inspections', coalesce((select jsonb_agg(jsonb_build_object('page_key', encode(i.page_key, 'hex'), 'page', i.page_url_display,
        'verdict', i.verdict, 'coverage_state', i.coverage_state, 'indexing_state', i.indexing_state, 'robots_txt_state', i.robots_txt_state,
        'page_fetch_state', i.page_fetch_state, 'canonical_match', i.canonical_match, 'inspected_at', i.inspected_at) order by i.inspected_at desc)
      from public.gsc_url_inspections as i where i.project_id = p_project_id and i.page_key = any (declining)), '[]'),
    'audit', audit - 'new_findings',
    'new_findings', audit -> 'new_findings',
    'website_changes', coalesce((select jsonb_agg(jsonb_build_object('task_id', t.id, 'title', t.title, 'action_type', t.action_type,
        'event', e.event, 'page', t.page_display, 'page_key', encode(t.page_key, 'hex'), 'at', e.created_at) order by e.created_at desc)
      from public.seo_task_events as e join public.seo_tasks as t on t.id = e.task_id
      where e.project_id = p_project_id and e.event in ('applied', 'rolled_back')
        and e.created_at >= (p_bs - 7)::timestamp at time zone 'America/Los_Angeles'
        and e.created_at < (p_ce + 1)::timestamp at time zone 'America/Los_Angeles'), '[]'));
end;
$$;
