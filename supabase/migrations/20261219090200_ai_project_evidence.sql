-- M5 AI Intelligence: the bounded evidence a model may see about one project (service_role only).
--
-- Only masked display columns are returned for URLs (url_display, key_display, *_display); raw URLs, evidence jsonb,
-- tokens, verification tokens, competitor URLs, user ids and e-mail addresses are never selected. Every list is
-- capped. The Edge Function sanitizes the text again, assigns source references and decides what to send.

create function public.ai_project_evidence(p_project_id uuid, p_page_key bytea default null)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  run_row public.analysis_runs%rowtype;
  last_day date;
  cur_start date;
  prev_start date;
  prev_end date;
  result jsonb;
begin
  if not exists (select 1 from public.projects where id = p_project_id) then
    return null;
  end if;
  -- The latest succeeded audit, preferring a full-site run over a homepage-only run.
  select * into run_row from public.analysis_runs where project_id = p_project_id and status = 'succeeded'
  order by (scope = 'site') desc, finished_at desc nulls last limit 1;
  select max(date) into last_day from public.gsc_daily_totals where project_id = p_project_id and search_type = 'web';
  if last_day is not null then
    cur_start := last_day - 27;
    prev_end := cur_start - 1;
    prev_start := prev_end - 27;
  end if;

  select jsonb_build_object(
    'project', (select jsonb_build_object('name', p.name, 'domain', p.domain, 'verified', p.verification_status = 'verified',
        'verified_at', p.verified_at) from public.projects p where p.id = p_project_id),
    'business', (select jsonb_build_object('industry', b.industry, 'products', to_jsonb(b.products_services[1:15]),
        'locations', to_jsonb(b.target_locations[1:10]), 'audience', left(b.target_audience, 500), 'updated_at', b.updated_at)
      from public.business_contexts b where b.project_id = p_project_id),
    'audit', case when run_row.id is null then null else jsonb_build_object('run_id', run_row.id, 'scope', run_row.scope,
        'finished_at', run_row.finished_at, 'pages_total', run_row.pages_total, 'pages_failed', run_row.pages_failed,
        'partial', run_row.partial) end,
    'pages', coalesce((select jsonb_agg(page order by sort_key) from (
        select jsonb_build_object('id', ap.id, 'key', encode(ap.url_key_hash, 'hex'), 'url', ap.url_display, 'title', left(ap.title, 300),
          'description', left(ap.meta_description, 400), 'indexability', ap.indexability, 'http_status', ap.http_status,
          'fetch_status', ap.fetch_status, 'word_count', ap.word_count, 'h1_count', ap.h1_count, 'inlinks', ap.inlinks_internal,
          'depth', ap.depth,
          'headings', coalesce((select jsonb_agg(jsonb_build_object('level', h.level, 'text', left(h.text, 160)) order by h.position)
            from (select * from public.analysis_page_headings h0 where h0.page_id = ap.id and h0.level <= 3 order by h0.position limit 12) h),
            '[]'::jsonb)) as page,
          (case when p_page_key is not null and ap.url_key_hash = p_page_key then 0 else 1 end, coalesce(ap.depth, 99), ap.url_display) as sort_key
        from public.analysis_pages ap where ap.run_id = run_row.id
        order by case when p_page_key is not null and ap.url_key_hash = p_page_key then 0 else 1 end, ap.depth nulls last, ap.url_display
        limit 25) pages), '[]'::jsonb),
    'findings', coalesce((select jsonb_agg(f order by rank, title) from (
        select jsonb_build_object('id', af.id, 'rule_id', af.rule_id, 'severity', af.severity, 'category', af.category,
          'title', left(af.title, 300), 'page_id', af.page_id, 'page', ap.url_display, 'attribution', af.attribution) as f,
          case af.severity when 'critical' then 0 when 'high' then 1 when 'medium' then 2 when 'low' then 3 else 4 end as rank, af.title
        from public.analysis_findings af left join public.analysis_pages ap on ap.id = af.page_id
        where af.run_id = run_row.id
        order by rank, af.title limit 40) findings), '[]'::jsonb),
    'search', (select jsonb_build_object('status', c.status, 'property', c.property_url, 'last_sync_at', c.last_sync_at,
        'last_day', last_day, 'current_start', cur_start, 'previous_start', prev_start, 'previous_end', prev_end,
        'current', (select jsonb_build_object('days', count(*), 'clicks', sum(t.clicks), 'impressions', sum(t.impressions),
            'position', round((sum(t.position * t.impressions) / nullif(sum(t.impressions), 0))::numeric, 1))
          from public.gsc_daily_totals t where t.project_id = p_project_id and t.search_type = 'web' and t.date between cur_start and last_day),
        'previous', (select jsonb_build_object('days', count(*), 'clicks', sum(t.clicks), 'impressions', sum(t.impressions),
            'position', round((sum(t.position * t.impressions) / nullif(sum(t.impressions), 0))::numeric, 1))
          from public.gsc_daily_totals t where t.project_id = p_project_id and t.search_type = 'web' and t.date between prev_start and prev_end))
      from public.gsc_connections c where c.project_id = p_project_id),
    'queries', coalesce((select jsonb_agg(q order by impressions desc) from (
        select jsonb_build_object('key', encode(d.key_hash, 'hex'), 'query', left(max(d.key_display), 200),
          'clicks', sum(d.clicks) filter (where d.date >= cur_start), 'impressions', sum(d.impressions) filter (where d.date >= cur_start),
          'position', round((sum(d.position * d.impressions) filter (where d.date >= cur_start)
            / nullif(sum(d.impressions) filter (where d.date >= cur_start), 0))::numeric, 1),
          'previous_impressions', coalesce(sum(d.impressions) filter (where d.date < cur_start), 0)) as q,
          coalesce(sum(d.impressions) filter (where d.date >= cur_start), 0) as impressions
        from public.gsc_dimension_daily d
        where last_day is not null and d.project_id = p_project_id and d.search_type = 'web' and d.dimension = 'query'
          and d.date between prev_start and last_day
        group by d.key_hash order by 2 desc limit 25) queries), '[]'::jsonb),
    'search_pages', coalesce((select jsonb_agg(sp order by impressions desc) from (
        select jsonb_build_object('key', encode(coalesce((array_agg(d.page_key_hash) filter (where d.page_key_hash is not null))[1], d.key_hash), 'hex'), 'url', left(max(d.key_display), 500),
          'clicks', sum(d.clicks), 'impressions', sum(d.impressions),
          'position', round((sum(d.position * d.impressions) / nullif(sum(d.impressions), 0))::numeric, 1)) as sp,
          sum(d.impressions) as impressions
        from public.gsc_dimension_daily d
        where last_day is not null and d.project_id = p_project_id and d.search_type = 'web' and d.dimension = 'page'
          and d.date between cur_start and last_day
        group by d.key_hash order by 2 desc limit 15) pages), '[]'::jsonb),
    'recommendations', coalesce((select jsonb_agg(r order by rank) from (
        select jsonb_build_object('id', sr.id, 'type', sr.type, 'priority', sr.priority, 'title', left(sr.title, 300),
          'explanation', left(sr.explanation, 800), 'next_action', left(sr.next_action, 500), 'effort', sr.effort,
          'page', sr.subject_page_display, 'page_key', encode(sr.subject_page_key_hash, 'hex'), 'query', left(sr.subject_query, 200),
          'topic', left(sr.subject_topic, 200), 'sources', to_jsonb(sr.sources), 'last_detected_at', sr.last_detected_at) as r,
          case sr.priority when 'high' then 0 when 'medium' then 1 else 2 end as rank
        from public.seo_recommendations sr where sr.project_id = p_project_id and sr.status = 'open'
        order by rank, sr.last_detected_at desc limit 25) recs), '[]'::jsonb),
    'inspections', coalesce((select jsonb_agg(jsonb_build_object('key', encode(i.page_key, 'hex'), 'url', i.page_url_display,
        'verdict', i.verdict, 'coverage_state', i.coverage_state, 'indexing_state', i.indexing_state, 'canonical_match', i.canonical_match,
        'inspected_at', i.inspected_at) order by i.inspected_at desc)
      from (select * from public.gsc_url_inspections where project_id = p_project_id order by inspected_at desc limit 10) i), '[]'::jsonb),
    'candidates', coalesce((select jsonb_agg(jsonb_build_object('phrase', left(c.phrase, 200), 'relevance', c.relevance,
        'pages', c.page_count) order by c.page_count desc, c.phrase)
      from (select * from public.seo_content_candidates where project_id = p_project_id order by page_count desc, phrase limit 25) c),
      '[]'::jsonb),
    'insights', (select jsonb_build_object('generated_at', s.generated_at, 'search_console_included', s.search_console_included,
        'engine_version', s.engine_version) from public.seo_insight_state s where s.project_id = p_project_id)
  ) into result;
  return result;
end;
$$;

revoke all on function public.ai_project_evidence(uuid, bytea) from public, anon, authenticated;
grant execute on function public.ai_project_evidence(uuid, bytea) to service_role;
