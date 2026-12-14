-- M8 (part 1): Google algorithm updates, impact assessments and recovery items.
--
-- * search_updates holds Google's official announcements (Google Search Status Dashboard) once for every tenant: it
--   holds no organization data. Ingestion is idempotent per (source, external_id); a changed announcement (dates,
--   status, text) becomes a new revision, and the previous version is kept in search_update_revisions (append-only).
-- * search_update_sync records the ingestion state; one ingestion runs at a time (a lease with a token).
-- * seo_update_assessments: one deterministic impact assessment per project and update, written only through
--   seo_store_update_assessments with a generation (seo_monitoring_begin), so an older assessment that finishes last
--   changes nothing. Members read the masked result only.
-- * seo_recovery_items: the team's decisions on deterministic recovery recommendations (dismiss, edit, task created).
-- * Tasks created from a recovery recommendation are ordinary Action Plan tasks (source 'algorithm_update').

-- ---------------------------------------------------------------------------
-- Official updates (global, read by every signed-in user)
-- ---------------------------------------------------------------------------

create table public.search_updates (
  id uuid primary key default gen_random_uuid(),
  source text not null check (source in ('google_search_status')),
  external_id text not null check (external_id ~ '^[A-Za-z0-9_-]{4,64}$'),
  kind text not null check (kind in ('core_update', 'spam_update', 'ranking_update', 'discover_update', 'crawling_incident',
    'indexing_incident', 'serving_incident', 'other_incident')),
  title text not null check (length(title) between 1 and 300),
  summary text check (summary is null or length(summary) <= 2000),
  posts jsonb not null default '[]' check (jsonb_typeof(posts) = 'array' and jsonb_array_length(posts) <= 30),
  status text not null check (status in ('ongoing', 'completed')),
  severity text check (severity is null or severity in ('low', 'medium', 'high')),
  status_impact text check (status_impact is null or status_impact ~ '^[A-Z_]{1,40}$'),
  products text[] not null default '{}' check (cardinality(products) <= 10),
  started_at timestamptz not null,
  ended_at timestamptz,
  -- Search Console reports days in Pacific time: the rollout's days are the Pacific dates of its start and end.
  start_date date not null,
  end_date date,
  source_url text not null check (source_url ~ '^https://status\.search\.google\.com/' and length(source_url) <= 300),
  docs_url text check (docs_url is null or (docs_url ~ '^https://([a-z0-9-]+\.)*google\.com/' and length(docs_url) <= 500)),
  source_created_at timestamptz,
  source_modified_at timestamptz,
  content_hash bytea not null check (length(content_hash) = 32),
  revision integer not null default 1 check (revision >= 1),
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  revised_at timestamptz,
  unique (source, external_id),
  constraint search_updates_status check ((status = 'completed') = (ended_at is not null) and (ended_at is null) = (end_date is null)),
  constraint search_updates_dates check (end_date is null or end_date >= start_date)
);
create index search_updates_start_idx on public.search_updates (start_date desc);

-- Every version of an announcement (revision 1 = first seen). previous: the stored fields before the revision.
create table public.search_update_revisions (
  id bigint generated always as identity primary key,
  update_id uuid not null references public.search_updates (id) on delete cascade,
  revision integer not null check (revision >= 1),
  content_hash bytea not null check (length(content_hash) = 32),
  changed text[] not null default '{}',
  previous jsonb,
  recorded_at timestamptz not null default now(),
  unique (update_id, revision)
);

create table public.search_update_sync (
  source text primary key check (source in ('google_search_status')),
  lease_token uuid,
  lease_until timestamptz,
  last_attempt_at timestamptz,
  last_success_at timestamptz,
  last_status text check (last_status is null or last_status in ('succeeded', 'failed')),
  last_error_code text check (last_error_code is null or last_error_code ~ '^[A-Z_]{1,60}$'),
  items_seen integer not null default 0 check (items_seen >= 0),
  inserted integer not null default 0 check (inserted >= 0),
  revised integer not null default 0 check (revised >= 0),
  unchanged integer not null default 0 check (unchanged >= 0)
);

-- ---------------------------------------------------------------------------
-- Per-project assessments and recovery decisions
-- ---------------------------------------------------------------------------

create table public.seo_update_assessments (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null,
  organization_id uuid not null,
  update_id uuid not null references public.search_updates (id) on delete cascade,
  engine_version text not null check (engine_version ~ '^impact-v[0-9]{1,3}$'),
  generation bigint not null check (generation > 0),
  update_revision integer not null check (update_revision >= 1),
  outcome text not null check (outcome in ('decline', 'improvement', 'no_material_change', 'mixed', 'insufficient_data', 'pending',
    'not_applicable')),
  stage text not null check (stage in ('final', 'early', 'preliminary', 'none')),
  detail text check (detail is null or length(detail) <= 600),
  data_through date,
  baseline_start date,
  baseline_end date,
  rollout_start date not null,
  rollout_end date,
  post_start date,
  post_end date,
  window_days integer check (window_days is null or window_days between 7 and 28),
  result jsonb not null default '{}' check (jsonb_typeof(result) = 'object'),
  result_display jsonb generated always as (audit_internal.mask_jsonb(result, 0)) stored,
  assessed_at timestamptz not null default now(),
  foreign key (project_id, organization_id) references public.projects (id, organization_id) on delete cascade,
  unique (project_id, update_id),
  constraint seo_update_assessments_windows check (
    (baseline_start is null) = (baseline_end is null) and (post_start is null) = (post_end is null)
    and (baseline_end is null or baseline_end < rollout_start)
    and (post_start is null or window_days is null or post_end - post_start = baseline_end - baseline_start))
);

create table public.seo_recovery_items (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null,
  organization_id uuid not null,
  update_id uuid not null references public.search_updates (id) on delete cascade,
  item_key text not null check (item_key ~ '^[a-z0-9_:.-]{1,120}$'),
  status text not null default 'open' check (status in ('open', 'dismissed', 'task_created')),
  action_override text check (action_override is null or length(action_override) between 1 and 2000),
  note text check (note is null or length(note) <= 500),
  task_id uuid,
  updated_by text not null check (length(btrim(updated_by)) between 1 and 200),
  updated_at timestamptz not null default now(),
  foreign key (project_id, organization_id) references public.projects (id, organization_id) on delete cascade,
  unique (project_id, update_id, item_key),
  constraint seo_recovery_items_task check ((status = 'task_created') = (task_id is not null))
);

-- One manual assessment per project at a time (as seo_monitoring_reservations).
create table public.seo_impact_reservations (
  project_id uuid primary key,
  organization_id uuid not null,
  token uuid not null,
  reserved_at timestamptz not null default now(),
  foreign key (project_id, organization_id) references public.projects (id, organization_id) on delete cascade
);

-- ---------------------------------------------------------------------------
-- Row Level Security and privileges
-- ---------------------------------------------------------------------------

alter table public.search_updates enable row level security;
alter table public.search_updates force row level security;
alter table public.search_update_revisions enable row level security;
alter table public.search_update_revisions force row level security;
alter table public.search_update_sync enable row level security;
alter table public.search_update_sync force row level security;
alter table public.seo_update_assessments enable row level security;
alter table public.seo_update_assessments force row level security;
alter table public.seo_recovery_items enable row level security;
alter table public.seo_recovery_items force row level security;
alter table public.seo_impact_reservations enable row level security;

-- Official announcements are public information and carry no tenant data.
create policy "signed-in users read official updates" on public.search_updates for select to authenticated using (true);
create policy "signed-in users read update revisions" on public.search_update_revisions for select to authenticated using (true);
create policy "signed-in users read update sync state" on public.search_update_sync for select to authenticated using (true);
create policy "members read update assessments" on public.seo_update_assessments for select to authenticated
  using (seo_internal.is_member(organization_id));
create policy "members read recovery items" on public.seo_recovery_items for select to authenticated
  using (seo_internal.is_member(organization_id));

revoke all on table public.search_updates, public.search_update_revisions, public.search_update_sync, public.seo_update_assessments,
  public.seo_recovery_items, public.seo_impact_reservations from public, anon, authenticated;
revoke all on sequence public.search_update_revisions_id_seq from public, anon, authenticated;
revoke update, delete, truncate on table public.search_update_revisions from service_role;

grant select (id, source, external_id, kind, title, summary, posts, status, severity, status_impact, products, started_at, ended_at,
  start_date, end_date, source_url, docs_url, source_created_at, source_modified_at, revision, first_seen_at, last_seen_at, revised_at)
  on public.search_updates to authenticated;
-- Not: previous (the full earlier version is shown through the detail read as the changed field names only).
grant select (id, update_id, revision, changed, recorded_at) on public.search_update_revisions to authenticated;
-- Not: lease_token, lease_until.
grant select (source, last_attempt_at, last_success_at, last_status, last_error_code, items_seen, inserted, revised, unchanged)
  on public.search_update_sync to authenticated;
-- Not: generation, result (raw).
grant select (id, project_id, organization_id, update_id, engine_version, update_revision, outcome, stage, detail, data_through,
  baseline_start, baseline_end, rollout_start, rollout_end, post_start, post_end, window_days, result_display, assessed_at)
  on public.seo_update_assessments to authenticated;
-- Not: updated_by.
grant select (id, project_id, organization_id, update_id, item_key, status, action_override, note, task_id, updated_at)
  on public.seo_recovery_items to authenticated;

-- ---------------------------------------------------------------------------
-- Ingestion (service_role only)
-- ---------------------------------------------------------------------------

-- Starts an ingestion: a token while no other ingestion holds an unexpired lease (one statement, so of simultaneous
-- calls exactly one receives it), null otherwise. Lease clamped to 30..900 seconds.
create function public.search_updates_sync_begin(p_source text, p_lease_seconds integer)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  claimed uuid;
begin
  insert into public.search_update_sync as s (source, lease_token, lease_until, last_attempt_at)
  values (p_source, gen_random_uuid(), now() + make_interval(secs => greatest(30, least(coalesce(p_lease_seconds, 300), 900))), now())
  on conflict (source) do update set lease_token = excluded.lease_token, lease_until = excluded.lease_until,
    last_attempt_at = excluded.last_attempt_at
    where s.lease_until is null or s.lease_until <= now()
  returning lease_token into claimed;
  return claimed;
end;
$$;

-- Stores one validated feed (items as produced by _shared/seo/updates/parse.ts) atomically and releases the lease.
-- SU001: the lease was lost (expired and taken by another ingestion): nothing is stored.
create function public.search_updates_store(p_source text, p_token uuid, p_items jsonb)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  item jsonb;
  existing public.search_updates%rowtype;
  hash bytea;
  changed text[];
  new_id uuid;
  n_inserted integer := 0;
  n_revised integer := 0;
  n_unchanged integer := 0;
begin
  perform 1 from public.search_update_sync where source = p_source and lease_token = p_token and lease_until > now() for update;
  if not found then
    raise exception 'the ingestion lease was lost' using errcode = 'SU001';
  end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) > 500 then
    raise exception 'invalid items' using errcode = '22023';
  end if;
  for item in select value from jsonb_array_elements(p_items) loop
    hash := decode(item ->> 'content_hash', 'hex');
    select * into existing from public.search_updates where source = p_source and external_id = item ->> 'external_id' for update;
    if existing.id is null then
      insert into public.search_updates (source, external_id, kind, title, summary, posts, status, severity, status_impact, products,
        started_at, ended_at, start_date, end_date, source_url, docs_url, source_created_at, source_modified_at, content_hash)
      values (p_source, item ->> 'external_id', item ->> 'kind', item ->> 'title', item ->> 'summary', coalesce(item -> 'posts', '[]'),
        item ->> 'status', item ->> 'severity', item ->> 'status_impact',
        coalesce(array(select jsonb_array_elements_text(coalesce(item -> 'products', '[]'))), '{}'),
        (item ->> 'started_at')::timestamptz, (item ->> 'ended_at')::timestamptz, (item ->> 'start_date')::date, (item ->> 'end_date')::date,
        item ->> 'source_url', item ->> 'docs_url', (item ->> 'source_created_at')::timestamptz, (item ->> 'source_modified_at')::timestamptz, hash)
      returning id into new_id;
      insert into public.search_update_revisions (update_id, revision, content_hash, changed) values (new_id, 1, hash, '{created}');
      n_inserted := n_inserted + 1;
    elsif existing.content_hash <> hash then
      changed := array_remove(array[
        case when existing.kind is distinct from item ->> 'kind' then 'kind' end,
        case when existing.title is distinct from item ->> 'title' then 'title' end,
        case when existing.summary is distinct from item ->> 'summary' then 'summary' end,
        case when existing.posts is distinct from coalesce(item -> 'posts', '[]') then 'posts' end,
        case when existing.status is distinct from item ->> 'status' then 'status' end,
        case when existing.severity is distinct from item ->> 'severity' then 'severity' end,
        case when existing.started_at is distinct from (item ->> 'started_at')::timestamptz then 'started_at' end,
        case when existing.ended_at is distinct from (item ->> 'ended_at')::timestamptz then 'ended_at' end,
        case when existing.docs_url is distinct from item ->> 'docs_url' then 'docs_url' end,
        case when existing.products is distinct from coalesce(array(select jsonb_array_elements_text(coalesce(item -> 'products', '[]'))), '{}')
          then 'products' end], null);
      insert into public.search_update_revisions (update_id, revision, content_hash, changed, previous)
      values (existing.id, existing.revision + 1, hash, changed, jsonb_build_object('kind', existing.kind, 'title', existing.title,
        'summary', existing.summary, 'posts', existing.posts, 'status', existing.status, 'severity', existing.severity,
        'started_at', existing.started_at, 'ended_at', existing.ended_at, 'docs_url', existing.docs_url, 'products', to_jsonb(existing.products)));
      update public.search_updates set kind = item ->> 'kind', title = item ->> 'title', summary = item ->> 'summary',
        posts = coalesce(item -> 'posts', '[]'), status = item ->> 'status', severity = item ->> 'severity',
        status_impact = item ->> 'status_impact',
        products = coalesce(array(select jsonb_array_elements_text(coalesce(item -> 'products', '[]'))), '{}'),
        started_at = (item ->> 'started_at')::timestamptz, ended_at = (item ->> 'ended_at')::timestamptz,
        start_date = (item ->> 'start_date')::date, end_date = (item ->> 'end_date')::date, source_url = item ->> 'source_url',
        docs_url = item ->> 'docs_url', source_created_at = (item ->> 'source_created_at')::timestamptz,
        source_modified_at = (item ->> 'source_modified_at')::timestamptz, content_hash = hash, revision = existing.revision + 1,
        revised_at = now(), last_seen_at = now()
      where id = existing.id;
      n_revised := n_revised + 1;
    else
      update public.search_updates set last_seen_at = now() where id = existing.id;
      n_unchanged := n_unchanged + 1;
    end if;
    existing := null;
  end loop;
  update public.search_update_sync set lease_token = null, lease_until = null, last_success_at = now(), last_status = 'succeeded',
    last_error_code = null, items_seen = jsonb_array_length(p_items), inserted = n_inserted, revised = n_revised, unchanged = n_unchanged
  where source = p_source;
  return jsonb_build_object('inserted', n_inserted, 'revised', n_revised, 'unchanged', n_unchanged);
end;
$$;

-- Records a failed ingestion (stored updates are kept) and releases the lease; only the token's own lease.
create function public.search_updates_sync_fail(p_source text, p_token uuid, p_code text)
returns jsonb
language plpgsql
set search_path = ''
as $$
begin
  update public.search_update_sync set lease_token = null, lease_until = null, last_status = 'failed',
    last_error_code = case when p_code ~ '^[A-Z_]{1,60}$' then p_code else 'SYNC_FAILED' end
  where source = p_source and lease_token = p_token;
  return jsonb_build_object('recorded', found);
end;
$$;

-- ---------------------------------------------------------------------------
-- Assessment inputs and storage (service_role only)
-- ---------------------------------------------------------------------------

-- Daily web-search property totals for a range: fetched days carry values (a fetched day without a row is zero),
-- days never fetched are unavailable (null values), never zero.
create function public.seo_update_site_days(p_project_id uuid, p_start date, p_end date)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('date', d.day, 'fetched', f.date is not null,
      'clicks', case when f.date is not null then coalesce(t.clicks, 0) end,
      'impressions', case when f.date is not null then coalesce(t.impressions, 0) end, 'position', t.position) order by d.day), '[]')
  from (select g::date as day from generate_series(p_start, p_end, interval '1 day') as g) as d
  left join public.gsc_fetched_days as f on f.project_id = p_project_id and f.search_type = 'web' and f.dimension_set = 'date' and f.date = d.day
  left join public.gsc_daily_totals as t on t.project_id = p_project_id and t.search_type = 'web' and t.date = d.day
  where p_end - p_start between 0 and 800;
$$;

-- The project's earliest and latest fetched web day.
create function public.seo_update_data_range(p_project_id uuid)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object('first_day', min(f.date), 'last_day', max(f.date))
  from public.gsc_fetched_days as f where f.project_id = p_project_id and f.search_type = 'web' and f.dimension_set = 'date';
$$;

-- Evidence for one assessment: contributors over the two equal windows (post p_cs..p_ce against baseline p_bs..p_be),
-- monitored keywords, landing-page changes of the main queries, breadth of query changes, URL Inspection results of the
-- pages that declined most, audit findings that are new since the last audit before the rollout, and changes Asimply
-- applied to the website. Display values only (masked page addresses); never a cause.
create function public.seo_update_impact_evidence(p_project_id uuid, p_cs date, p_ce date, p_bs date, p_be date, p_rollout_start date)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  pages jsonb := seo_internal.delta_rows(p_project_id, 'page', 'key', p_cs, p_ce, p_bs, p_be, null, null, 15);
  declining bytea[];
  latest uuid := seo_internal.latest_run(p_project_id);
  before_run uuid;
begin
  declining := array(select decode(item ->> 'page_key', 'hex') from jsonb_array_elements(pages) as item
                     where item ->> 'side' = 'decline' and item ->> 'page_key' is not null limit 8);
  select run.id into before_run from public.analysis_runs as run
  where run.project_id = p_project_id and run.status = 'succeeded' and run.finished_at < p_rollout_start::timestamptz
  order by run.finished_at desc limit 1;
  return jsonb_build_object(
    'pages', pages,
    'queries', seo_internal.delta_rows(p_project_id, 'query', 'key', p_cs, p_ce, p_bs, p_be, null, null, 15),
    'devices', seo_internal.delta_rows(p_project_id, 'device', 'key', p_cs, p_ce, p_bs, p_be, null, null, 5),
    'countries', seo_internal.delta_rows(p_project_id, 'country', 'key', p_cs, p_ce, p_bs, p_be, null, null, 6),
    'coverage', jsonb_build_object(
      'query', seo_internal.coverage(p_project_id, 'web', 'query', p_bs, p_ce),
      'page', seo_internal.coverage(p_project_id, 'web', 'page', p_bs, p_ce),
      'query_page', seo_internal.coverage(p_project_id, 'web', 'query_page', p_bs, p_ce)),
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
    'audit', jsonb_build_object(
      'latest', (select jsonb_build_object('run_id', run.id, 'finished_at', run.finished_at, 'scope', run.scope)
        from public.analysis_runs as run where run.id = latest),
      'before', (select jsonb_build_object('run_id', run.id, 'finished_at', run.finished_at, 'scope', run.scope)
        from public.analysis_runs as run where run.id = before_run)),
    'new_findings', case when latest is not null and before_run is not null and latest <> before_run then coalesce((
      select jsonb_agg(item order by rank, title) from (
        select jsonb_build_object('id', f.id, 'run_id', f.run_id, 'rule_id', f.rule_id, 'severity', f.severity, 'category', f.category,
          'title', f.title, 'page', page.url_display, 'page_key', encode(page.url_key_hash, 'hex'),
          'on_declining_page', page.url_key_hash = any (declining)) as item,
          case f.severity when 'critical' then 0 when 'high' then 1 when 'medium' then 2 else 3 end as rank, f.title
        from public.analysis_findings as f left join public.analysis_pages as page on page.id = f.page_id
        where f.run_id = latest and not exists (select 1 from public.analysis_findings as old
          where old.run_id = before_run and old.fingerprint = f.fingerprint)
        order by rank, f.title limit 15) as found), '[]') end,
    'website_changes', coalesce((select jsonb_agg(jsonb_build_object('task_id', t.id, 'title', t.title, 'action_type', t.action_type,
        'event', e.event, 'page', t.page_display, 'page_key', encode(t.page_key, 'hex'), 'at', e.created_at) order by e.created_at desc)
      from public.seo_task_events as e join public.seo_tasks as t on t.id = e.task_id
      where e.project_id = p_project_id and e.event in ('applied', 'rolled_back')
        and e.created_at >= (p_bs - 7)::timestamptz and e.created_at < (p_ce + 1)::timestamptz), '[]'));
end;
$$;

create function public.seo_impact_reserve(p_project_id uuid, p_interval_seconds integer)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  org uuid;
  span interval := make_interval(secs => greatest(60, least(coalesce(p_interval_seconds, 120), 3600)));
  claimed uuid;
begin
  select organization_id into org from public.projects where id = p_project_id;
  if org is null then
    raise exception 'project not found' using errcode = 'P0002';
  end if;
  insert into public.seo_impact_reservations as r (project_id, organization_id, token, reserved_at)
  values (p_project_id, org, gen_random_uuid(), now())
  on conflict (project_id) do update set token = excluded.token, reserved_at = excluded.reserved_at
    where r.reserved_at <= now() - span
  returning token into claimed;
  return jsonb_build_object('reserved', claimed is not null, 'token', claimed);
end;
$$;

create function public.seo_impact_release(p_project_id uuid, p_token uuid)
returns jsonb
language plpgsql
set search_path = ''
as $$
begin
  delete from public.seo_impact_reservations where project_id = p_project_id and token = p_token;
  return jsonb_build_object('released', found);
end;
$$;

-- Stores the assessments of one run for a project (payload: generation, assessments[]). Under a per-project lock, an
-- assessment is skipped as stale when the stored one has a later generation or covers later data.
create function public.seo_store_update_assessments(p_project_id uuid, p_payload jsonb)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  org uuid;
  item jsonb;
  stored public.seo_update_assessments%rowtype;
  run_generation bigint := case when jsonb_typeof(p_payload -> 'generation') = 'number' then (p_payload ->> 'generation')::bigint end;
  n_stored integer := 0;
  n_stale integer := 0;
begin
  select organization_id into org from public.projects where id = p_project_id;
  if org is null then
    raise exception 'project not found' using errcode = 'P0002';
  end if;
  if run_generation is null or run_generation <= 0 then
    raise exception 'an assessment generation is required' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('seo_impact:' || p_project_id::text, 0));
  for item in select value from jsonb_array_elements(coalesce(p_payload -> 'assessments', '[]')) loop
    select * into stored from public.seo_update_assessments where project_id = p_project_id and update_id = (item ->> 'update_id')::uuid;
    if stored.id is not null and (stored.generation > run_generation
        or (stored.data_through is not null and (item ->> 'data_through') is not null and (item ->> 'data_through')::date < stored.data_through)) then
      n_stale := n_stale + 1;
      stored := null;
      continue;
    end if;
    insert into public.seo_update_assessments (project_id, organization_id, update_id, engine_version, generation, update_revision, outcome,
      stage, detail, data_through, baseline_start, baseline_end, rollout_start, rollout_end, post_start, post_end, window_days, result, assessed_at)
    values (p_project_id, org, (item ->> 'update_id')::uuid, item ->> 'engine_version', run_generation, (item ->> 'update_revision')::integer,
      item ->> 'outcome', item ->> 'stage', left(item ->> 'detail', 600), (item ->> 'data_through')::date, (item ->> 'baseline_start')::date,
      (item ->> 'baseline_end')::date, (item ->> 'rollout_start')::date, (item ->> 'rollout_end')::date, (item ->> 'post_start')::date,
      (item ->> 'post_end')::date, (item ->> 'window_days')::integer, coalesce(item -> 'result', '{}'), now())
    on conflict (project_id, update_id) do update set engine_version = excluded.engine_version, generation = excluded.generation,
      update_revision = excluded.update_revision, outcome = excluded.outcome, stage = excluded.stage, detail = excluded.detail,
      data_through = excluded.data_through, baseline_start = excluded.baseline_start, baseline_end = excluded.baseline_end,
      rollout_start = excluded.rollout_start, rollout_end = excluded.rollout_end, post_start = excluded.post_start,
      post_end = excluded.post_end, window_days = excluded.window_days, result = excluded.result, assessed_at = excluded.assessed_at;
    n_stored := n_stored + 1;
    stored := null;
  end loop;
  return jsonb_build_object('stored', n_stored, 'stale', n_stale);
end;
$$;

-- ---------------------------------------------------------------------------
-- Recovery decisions (service_role only; the role is re-checked here)
-- ---------------------------------------------------------------------------

create function seo_internal.recovery_item_exists(p_project_id uuid, p_update_id uuid, p_key text)
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (select 1 from public.seo_update_assessments as a, jsonb_array_elements(coalesce(a.result -> 'recovery' -> 'items', '[]')) as i
    where a.project_id = p_project_id and a.update_id = p_update_id and i ->> 'key' = p_key);
$$;
revoke all on function seo_internal.recovery_item_exists(uuid, uuid, text) from public, anon, authenticated;
grant execute on function seo_internal.recovery_item_exists(uuid, uuid, text) to service_role;

-- Saves a person's decision on a recovery recommendation: 'open' or 'dismissed', an edited action and a note.
-- MS001: not an owner, admin or editor; P0002: no such recommendation; RC001: a task already exists for it.
create function public.seo_recovery_item_save(p_project_id uuid, p_update_id uuid, p_key text, p_status text, p_action text,
  p_note text, p_actor text)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  org uuid;
  current_row public.seo_recovery_items%rowtype;
begin
  if p_status is null or p_status not in ('open', 'dismissed') then
    raise exception 'invalid status' using errcode = '22023';
  end if;
  select organization_id into org from public.projects where id = p_project_id;
  if org is null or not seo_internal.recovery_item_exists(p_project_id, p_update_id, p_key) then
    raise exception 'recovery recommendation not found' using errcode = 'P0002';
  end if;
  if coalesce(seo_internal.actor_role(org, p_actor), '') not in ('owner', 'admin', 'editor') then
    raise exception 'an owner, admin or editor role is required' using errcode = 'MS001';
  end if;
  select * into current_row from public.seo_recovery_items where project_id = p_project_id and update_id = p_update_id and item_key = p_key for update;
  if current_row.status = 'task_created' then
    raise exception 'a task exists for this recommendation' using errcode = 'RC001';
  end if;
  insert into public.seo_recovery_items (project_id, organization_id, update_id, item_key, status, action_override, note, updated_by, updated_at)
  values (p_project_id, org, p_update_id, p_key, p_status, nullif(left(btrim(coalesce(p_action, '')), 2000), ''),
    nullif(left(btrim(coalesce(p_note, '')), 500), ''), p_actor, now())
  on conflict (project_id, update_id, item_key) do update set status = excluded.status, action_override = excluded.action_override,
    note = excluded.note, updated_by = excluded.updated_by, updated_at = excluded.updated_at;
  return jsonb_build_object('status', p_status);
end;
$$;

-- Records that a task was created from a recovery recommendation (idempotent).
create function public.seo_recovery_task_created(p_project_id uuid, p_update_id uuid, p_key text, p_task_id uuid, p_actor text)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  org uuid;
begin
  select organization_id into org from public.projects where id = p_project_id;
  if org is null or not seo_internal.recovery_item_exists(p_project_id, p_update_id, p_key) then
    raise exception 'recovery recommendation not found' using errcode = 'P0002';
  end if;
  insert into public.seo_recovery_items (project_id, organization_id, update_id, item_key, status, task_id, updated_by, updated_at)
  values (p_project_id, org, p_update_id, p_key, 'task_created', p_task_id, p_actor, now())
  on conflict (project_id, update_id, item_key) do update set status = 'task_created', task_id = excluded.task_id,
    updated_by = excluded.updated_by, updated_at = excluded.updated_at;
  return jsonb_build_object('status', 'task_created', 'task_id', p_task_id);
end;
$$;

-- The facts of one assessment for the AI Recovery Advisor (service_role; masked values only).
create function public.seo_update_ai_evidence(p_project_id uuid, p_update_id uuid)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object('update', jsonb_build_object('id', u.id, 'kind', u.kind, 'title', u.title, 'summary', u.summary,
      'status', u.status, 'start_date', u.start_date, 'end_date', u.end_date, 'source_url', u.source_url, 'docs_url', u.docs_url,
      'revision', u.revision),
    'assessment', jsonb_build_object('outcome', a.outcome, 'stage', a.stage, 'detail', a.detail, 'engine_version', a.engine_version,
      'data_through', a.data_through, 'baseline_start', a.baseline_start, 'baseline_end', a.baseline_end, 'rollout_start', a.rollout_start,
      'rollout_end', a.rollout_end, 'post_start', a.post_start, 'post_end', a.post_end, 'window_days', a.window_days,
      'update_revision', a.update_revision, 'assessed_at', a.assessed_at, 'result', a.result_display))
  from public.search_updates as u join public.seo_update_assessments as a on a.update_id = u.id
  where u.id = p_update_id and a.project_id = p_project_id;
$$;

revoke all on function public.search_updates_sync_begin(text, integer), public.search_updates_store(text, uuid, jsonb),
  public.search_updates_sync_fail(text, uuid, text), public.seo_update_site_days(uuid, date, date), public.seo_update_data_range(uuid),
  public.seo_update_impact_evidence(uuid, date, date, date, date, date), public.seo_impact_reserve(uuid, integer),
  public.seo_impact_release(uuid, uuid), public.seo_store_update_assessments(uuid, jsonb),
  public.seo_recovery_item_save(uuid, uuid, text, text, text, text, text), public.seo_recovery_task_created(uuid, uuid, text, uuid, text),
  public.seo_update_ai_evidence(uuid, uuid) from public, anon, authenticated;
grant execute on function public.search_updates_sync_begin(text, integer), public.search_updates_store(text, uuid, jsonb),
  public.search_updates_sync_fail(text, uuid, text), public.seo_update_site_days(uuid, date, date), public.seo_update_data_range(uuid),
  public.seo_update_impact_evidence(uuid, date, date, date, date, date), public.seo_impact_reserve(uuid, integer),
  public.seo_impact_release(uuid, uuid), public.seo_store_update_assessments(uuid, jsonb),
  public.seo_recovery_item_save(uuid, uuid, text, text, text, text, text), public.seo_recovery_task_created(uuid, uuid, text, uuid, text),
  public.seo_update_ai_evidence(uuid, uuid) to service_role;

-- ---------------------------------------------------------------------------
-- Member reads (security invoker under RLS)
-- ---------------------------------------------------------------------------

-- The update timeline with this project's assessment summary, the ingestion state and the project's data range.
create function public.seo_search_updates(p_project_id uuid)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
begin
  if not seo_internal.project_ok(p_project_id) then
    return jsonb_build_object('status', 'not_found');
  end if;
  return jsonb_build_object('status', 'ok',
    'sync', (select jsonb_build_object('last_attempt_at', s.last_attempt_at, 'last_success_at', s.last_success_at, 'last_status', s.last_status,
        'last_error_code', s.last_error_code, 'items_seen', s.items_seen, 'inserted', s.inserted, 'revised', s.revised)
      from public.search_update_sync as s where s.source = 'google_search_status'),
    'data_range', (select jsonb_build_object('first_day', min(f.date), 'last_day', max(f.date))
      from public.gsc_fetched_days as f where f.project_id = p_project_id and f.search_type = 'web' and f.dimension_set = 'date'),
    'updates', coalesce((select jsonb_agg(jsonb_build_object('id', u.id, 'kind', u.kind, 'title', u.title, 'status', u.status,
        'severity', u.severity, 'start_date', u.start_date, 'end_date', u.end_date, 'started_at', u.started_at, 'ended_at', u.ended_at,
        'source_url', u.source_url, 'docs_url', u.docs_url, 'revision', u.revision, 'revised_at', u.revised_at, 'last_seen_at', u.last_seen_at,
        'assessment', (select jsonb_build_object('outcome', a.outcome, 'stage', a.stage, 'detail', a.detail, 'assessed_at', a.assessed_at,
            'engine_version', a.engine_version, 'update_revision', a.update_revision, 'data_through', a.data_through,
            'window_days', a.window_days, 'headline', a.result_display -> 'headline')
          from public.seo_update_assessments as a where a.project_id = p_project_id and a.update_id = u.id))
        order by u.start_date desc, u.started_at desc)
      from (select s.id, s.kind, s.title, s.status, s.severity, s.start_date, s.end_date, s.started_at, s.ended_at, s.source_url, s.docs_url,
              s.revision, s.revised_at, s.last_seen_at
            from public.search_updates as s order by s.start_date desc, s.started_at desc limit 200) as u), '[]'));
end;
$$;

-- One update with its revisions, this project's assessment (masked), recovery decisions, overlapping updates and the
-- monitoring alerts and audits since the baseline began (for the progress timeline).
create function public.seo_search_update(p_project_id uuid, p_update_id uuid)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  u record;
  a record;
  since date;
begin
  if not seo_internal.project_ok(p_project_id) then
    return jsonb_build_object('status', 'not_found');
  end if;
  select s.id, s.kind, s.title, s.summary, s.posts, s.status, s.severity, s.status_impact, s.products, s.started_at, s.ended_at, s.start_date,
    s.end_date, s.source_url, s.docs_url, s.source_created_at, s.source_modified_at, s.revision, s.first_seen_at, s.last_seen_at, s.revised_at
  into u from public.search_updates as s where s.id = p_update_id;
  if u.id is null then
    return jsonb_build_object('status', 'not_found');
  end if;
  select x.id, x.engine_version, x.update_revision, x.outcome, x.stage, x.detail, x.data_through, x.baseline_start, x.baseline_end,
    x.rollout_start, x.rollout_end, x.post_start, x.post_end, x.window_days, x.result_display, x.assessed_at
  into a from public.seo_update_assessments as x where x.project_id = p_project_id and x.update_id = p_update_id;
  since := coalesce(a.baseline_start, u.start_date - 28);
  return jsonb_build_object('status', 'ok',
    'update', jsonb_build_object('id', u.id, 'kind', u.kind, 'title', u.title, 'summary', u.summary, 'posts', u.posts, 'status', u.status,
      'severity', u.severity, 'status_impact', u.status_impact, 'products', to_jsonb(u.products), 'started_at', u.started_at,
      'ended_at', u.ended_at, 'start_date', u.start_date, 'end_date', u.end_date, 'source_url', u.source_url, 'docs_url', u.docs_url,
      'source_created_at', u.source_created_at, 'source_modified_at', u.source_modified_at, 'revision', u.revision,
      'first_seen_at', u.first_seen_at, 'last_seen_at', u.last_seen_at, 'revised_at', u.revised_at),
    'revisions', coalesce((select jsonb_agg(jsonb_build_object('revision', r.revision, 'changed', to_jsonb(r.changed), 'recorded_at', r.recorded_at)
        order by r.revision) from public.search_update_revisions as r where r.update_id = u.id), '[]'),
    'assessment', case when a.id is not null then jsonb_build_object('engine_version', a.engine_version, 'update_revision', a.update_revision,
      'outcome', a.outcome, 'stage', a.stage, 'detail', a.detail, 'data_through', a.data_through, 'baseline_start', a.baseline_start,
      'baseline_end', a.baseline_end, 'rollout_start', a.rollout_start, 'rollout_end', a.rollout_end, 'post_start', a.post_start,
      'post_end', a.post_end, 'window_days', a.window_days, 'result', a.result_display, 'assessed_at', a.assessed_at) end,
    'recovery', coalesce((select jsonb_agg(jsonb_build_object('key', i.item_key, 'status', i.status, 'action_override', i.action_override,
        'note', i.note, 'task_id', i.task_id, 'updated_at', i.updated_at) order by i.item_key)
      from public.seo_recovery_items as i where i.project_id = p_project_id and i.update_id = u.id), '[]'),
    'overlapping', coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'kind', o.kind, 'title', o.title, 'start_date', o.start_date,
        'end_date', o.end_date, 'status', o.status) order by o.start_date)
      from public.search_updates as o where o.id <> u.id and o.start_date <= coalesce(a.post_end, coalesce(u.end_date, u.start_date) + 28)
        and coalesce(o.end_date, current_date) >= since), '[]'),
    'alerts', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'scope', e.scope, 'metric', e.metric, 'direction', e.direction,
        'severity', e.severity, 'status', e.status, 'condition', e.condition, 'query', e.subject_query, 'page', e.subject_page_display,
        'first_detected_at', e.first_detected_at, 'current_start', e.current_start, 'current_end', e.current_end) order by e.first_detected_at)
      from (select x.id, x.scope, x.metric, x.direction, x.severity, x.status, x.condition, x.subject_query, x.subject_page_display,
              x.first_detected_at, x.current_start, x.current_end
            from public.seo_performance_events as x where x.project_id = p_project_id and x.current_end >= since
            order by x.first_detected_at desc limit 30) as e), '[]'),
    'audits', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'scope', r.scope, 'status', r.status, 'finished_at', r.finished_at,
        'findings_count', r.findings_count) order by r.finished_at)
      from (select x.id, x.scope, x.status, x.finished_at, x.findings_count
            from public.analysis_runs as x where x.project_id = p_project_id and x.finished_at >= since::timestamptz
            order by x.finished_at desc limit 10) as r), '[]'));
end;
$$;

revoke all on function public.seo_search_updates(uuid), public.seo_search_update(uuid, uuid) from public, anon, authenticated;
grant execute on function public.seo_search_updates(uuid), public.seo_search_update(uuid, uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Action Plan and AI: recovery tasks and the Recovery Advisor
-- ---------------------------------------------------------------------------

alter table public.seo_tasks drop constraint seo_tasks_source_check;
alter table public.seo_tasks add constraint seo_tasks_source_check
  check (source in ('ai_plan', 'recommendation', 'suggestion', 'manual', 'audit_finding', 'performance_event', 'algorithm_update'));
drop index public.seo_tasks_open_source;
create unique index seo_tasks_open_source on public.seo_tasks (project_id, source, source_ref)
  where source_ref is not null and source in ('recommendation', 'suggestion', 'ai_plan', 'audit_finding', 'performance_event', 'algorithm_update')
    and status not in ('rejected');

alter table public.ai_generations drop constraint ai_generations_kind_check;
alter table public.ai_generations add constraint ai_generations_kind_check
  check (kind in ('summary', 'copilot', 'optimize', 'strategy', 'plan', 'event', 'recovery'));

-- Body as 20261222090100, with algorithm_update among the deduplicated sources.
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
    and source in ('recommendation', 'suggestion', 'ai_plan', 'audit_finding', 'performance_event', 'algorithm_update') and status <> 'rejected';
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
