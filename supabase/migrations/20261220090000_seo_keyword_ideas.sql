-- Keyword ideas (seo-v3): phrases built by fixed rules from the business context (each offering alone, with a target
-- location, with a target customer), compared with the audited pages. They are suggestions, kept apart from measured
-- Search Console queries and from the phrases found on the site. No volume, difficulty, cost or ranking is stored,
-- because none is known. Replaced as a whole by every insight generation; written by service_role only.

create table public.seo_keyword_ideas (
  id bigint generated always as identity primary key,
  project_id uuid not null,
  organization_id uuid not null,
  run_id uuid not null,
  position integer not null check (position between 1 and 100),
  phrase text not null check (length(phrase) between 2 and 200),
  phrase_hash bytea generated always as (audit_internal.url_hash_of(phrase)) stored,
  cluster text not null check (length(cluster) between 1 and 200),
  kind text not null check (kind in ('service', 'service_location', 'service_audience')),
  coverage text not null check (coverage in ('covered', 'partial', 'none')),
  target_page_id uuid,
  missing_terms text[] not null default '{}' check (cardinality(missing_terms) <= 10),
  ideas_version text not null check (ideas_version ~ '^ideas-v[0-9]{1,3}$'),
  created_at timestamptz not null default now(),
  foreign key (run_id, project_id, organization_id)
    references public.analysis_runs (id, project_id, organization_id) on delete cascade,
  foreign key (target_page_id, run_id) references public.analysis_pages (id, run_id) on delete cascade,
  unique (project_id, phrase_hash),
  -- A page is named exactly when the phrase is at least partly covered.
  check ((target_page_id is null) = (coverage = 'none'))
);

create index seo_keyword_ideas_run on public.seo_keyword_ideas (run_id);

alter table public.seo_keyword_ideas enable row level security;
alter table public.seo_keyword_ideas force row level security;
create policy "members read keyword ideas" on public.seo_keyword_ideas for select to authenticated
  using (seo_internal.is_member(organization_id));

revoke all on public.seo_keyword_ideas from public, anon, authenticated;
grant select (id, project_id, organization_id, run_id, position, phrase, phrase_hash, cluster, kind, coverage, target_page_id,
  missing_terms, ideas_version, created_at) on public.seo_keyword_ideas to authenticated;
grant select, insert, update, delete on public.seo_keyword_ideas to service_role;

-- The same function as 20261218090100, plus the keyword ideas. Grants are kept by "create or replace".
CREATE OR REPLACE FUNCTION public.seo_store_insights(p_project_id uuid, p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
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
    or jsonb_typeof(coalesce(p_payload -> 'keyword_ideas', '[]'::jsonb)) <> 'array'
    or jsonb_array_length(coalesce(p_payload -> 'keyword_ideas', '[]'::jsonb)) > 100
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

  -- Keyword ideas from the business context (seo-v3); older payloads have none.
  delete from public.seo_keyword_ideas where project_id = p_project_id;
  insert into public.seo_keyword_ideas (project_id, organization_id, run_id, position, phrase, cluster, kind, coverage, target_page_id,
    missing_terms, ideas_version)
  select p_project_id, org, (p_payload ->> 'audit_run_id')::uuid, item.position::integer, item.value ->> 'phrase', item.value ->> 'cluster',
    item.value ->> 'kind', item.value ->> 'coverage', (item.value ->> 'target_page_id')::uuid,
    array(select jsonb_array_elements_text(item.value -> 'missing_terms')), p_payload ->> 'ideas_version'
  from jsonb_array_elements(coalesce(p_payload -> 'keyword_ideas', '[]'::jsonb)) with ordinality as item(value, position);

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
$function$;

-- All ideas of a project (at most 100, so no cursor), in the order of the business context.
create function public.seo_keyword_ideas(p_project_id uuid)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
begin
  if not seo_internal.project_ok(p_project_id) then
    return jsonb_build_object('status', 'not_found');
  end if;
  return jsonb_build_object('status', 'ok', 'items', coalesce((
    select jsonb_agg(jsonb_build_object('phrase', idea.phrase, 'phrase_hash', encode(idea.phrase_hash, 'hex'), 'cluster', idea.cluster,
        'kind', idea.kind, 'coverage', idea.coverage, 'missing_terms', to_jsonb(idea.missing_terms), 'ideas_version', idea.ideas_version,
        'page', case when page.id is not null then jsonb_build_object('url', page.url_display, 'page_key', encode(page.url_key_hash, 'hex'),
          'title', page.title) end,
        'intent', coalesce(intent.intent, 'unknown'), 'intent_signals', coalesce(intent.signals, '[]'::jsonb),
        'observed_in_search_console', exists (select 1 from public.gsc_dimension_daily as row where row.project_id = p_project_id
          and row.dimension = 'query' and row.key_hash = idea.phrase_hash),
        'saved', (select jsonb_build_object('id', saved.id, 'tags', to_jsonb(saved.tags)) from public.seo_saved_keywords as saved
          where saved.project_id = p_project_id and saved.keyword_hash = idea.phrase_hash)) order by idea.position)
    from public.seo_keyword_ideas as idea
    left join public.analysis_pages as page on page.id = idea.target_page_id
    left join public.seo_keyword_intents as intent on intent.project_id = p_project_id and intent.keyword_hash = idea.phrase_hash
    where idea.project_id = p_project_id), '[]'::jsonb));
end;
$$;

revoke all on function public.seo_keyword_ideas(uuid) from public, anon, authenticated;
grant execute on function public.seo_keyword_ideas(uuid) to authenticated, service_role;
