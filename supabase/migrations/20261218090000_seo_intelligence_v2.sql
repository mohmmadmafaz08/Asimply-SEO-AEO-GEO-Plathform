-- M5 advanced SEO intelligence (engine seo-v2), schema part. docs/architecture/m5-seo-intelligence.md §12.
--
-- * Recommendations gain five types (emerging_query, declining_query, content_gap, internal_link, indexing_conflict),
--   two evidence sources (url_inspection, site_links), an estimated effort, a validation method and the list of
--   overlapping recommendations merged into them (related).
-- * Per-project evidence thresholds (seo_settings), written only through public.seo_save_settings (service role,
--   after the Edge Function editor check) and validated by the database as well.
-- * Google URL Inspection results (gsc_url_inspections) with a 24-hour cache and a per-project quota ledger
--   (gsc_inspection_usage, service role only). Raw page and canonical URLs are service-only; members read masked
--   *_display columns.
-- Grants follow ADR 0005: new objects are private; browser roles get column allowlists and exact function grants.

-- ---------------------------------------------------------------------------
-- Recommendations
-- ---------------------------------------------------------------------------

alter table public.seo_recommendations drop constraint seo_recommendations_type_check;
alter table public.seo_recommendations add constraint seo_recommendations_type_check check (type in ('low_ctr', 'near_first_page',
  'declining_performance', 'metadata_alignment', 'possible_overlap', 'weak_metadata', 'technical_issue_with_demand', 'intent_mismatch',
  'topic_coverage', 'emerging_query', 'declining_query', 'content_gap', 'internal_link', 'indexing_conflict'));
alter table public.seo_recommendations drop constraint seo_recommendations_sources_check;
alter table public.seo_recommendations add constraint seo_recommendations_sources_check check (cardinality(sources) between 1 and 6
  and sources <@ array['search_console', 'website_audit', 'business_context', 'intent_inference', 'content_candidates', 'url_inspection',
    'site_links']);
alter table public.seo_recommendations
  add column effort text check (effort is null or effort in ('low', 'medium', 'high')),
  add column validation text check (validation is null or length(validation) between 1 and 500),
  -- Overlapping recommendations merged into this one or about the same page: [{type, title}], titles carry no URL.
  add column related jsonb not null default '[]' check (jsonb_typeof(related) = 'array' and jsonb_array_length(related) <= 10);
grant select (effort, validation, related) on public.seo_recommendations to authenticated;

alter table public.seo_insight_state add column thresholds jsonb check (thresholds is null or jsonb_typeof(thresholds) = 'object');
grant select (thresholds) on public.seo_insight_state to authenticated;

-- ---------------------------------------------------------------------------
-- Evidence thresholds per project
-- ---------------------------------------------------------------------------

-- A threshold value: a JSON number within [lo, hi] (and whole when p_whole), or absent.
create function seo_internal.threshold_ok(p_thresholds jsonb, p_key text, p_lo numeric, p_hi numeric, p_whole boolean)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_thresholds -> p_key is null or (jsonb_typeof(p_thresholds -> p_key) = 'number'
    and (p_thresholds ->> p_key)::numeric between p_lo and p_hi
    and (not p_whole or (p_thresholds ->> p_key)::numeric = trunc((p_thresholds ->> p_key)::numeric)));
$$;

create function seo_internal.valid_thresholds(p_thresholds jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_thresholds is not null and jsonb_typeof(p_thresholds) = 'object'
    and not exists (select 1 from jsonb_object_keys(p_thresholds) as key where key not in ('min_query_impressions',
      'striking_min_impressions', 'striking_max_position', 'emerging_min_impressions', 'change_min_clicks', 'change_drop_ratio'))
    and seo_internal.threshold_ok(p_thresholds, 'min_query_impressions', 10, 100000, true)
    and seo_internal.threshold_ok(p_thresholds, 'striking_min_impressions', 10, 100000, true)
    and seo_internal.threshold_ok(p_thresholds, 'striking_max_position', 11, 50, false)
    and seo_internal.threshold_ok(p_thresholds, 'emerging_min_impressions', 10, 100000, true)
    and seo_internal.threshold_ok(p_thresholds, 'change_min_clicks', 5, 100000, true)
    and seo_internal.threshold_ok(p_thresholds, 'change_drop_ratio', 0.1, 0.9, false);
$$;
revoke all on function seo_internal.threshold_ok(jsonb, text, numeric, numeric, boolean), seo_internal.valid_thresholds(jsonb)
  from public, anon, authenticated;
grant execute on function seo_internal.threshold_ok(jsonb, text, numeric, numeric, boolean), seo_internal.valid_thresholds(jsonb)
  to service_role;

-- Overrides only: an absent key uses the engine default. updated_by is the Clerk user id (not readable by members).
create table public.seo_settings (
  project_id uuid primary key,
  organization_id uuid not null,
  thresholds jsonb not null default '{}' check (seo_internal.valid_thresholds(thresholds)),
  updated_by text not null check (length(btrim(updated_by)) > 0),
  updated_at timestamptz not null default now(),
  foreign key (project_id, organization_id) references public.projects (id, organization_id) on delete cascade
);

-- ---------------------------------------------------------------------------
-- Google URL Inspection
-- ---------------------------------------------------------------------------

-- The latest successful inspection per page key (the key members use: Search Console page key or audited url_key_hash).
-- Values are Google enums as reported; a failed refresh keeps the last result and records last_error_*.
create table public.gsc_url_inspections (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null,
  organization_id uuid not null,
  page_key bytea not null check (length(page_key) = 32),
  property_url text not null check (length(property_url) between 1 and 2048),
  page_url text not null check (page_url ~ '^https?://' and length(page_url) <= 2048),
  page_url_display text generated always as (audit_internal.mask_url(page_url)) stored,
  verdict text check (verdict is null or verdict in ('PASS', 'PARTIAL', 'FAIL', 'NEUTRAL', 'VERDICT_UNSPECIFIED')),
  coverage_state text check (coverage_state is null or length(coverage_state) between 1 and 200),
  indexing_state text check (indexing_state is null or indexing_state ~ '^[A-Z_]{1,64}$'),
  robots_txt_state text check (robots_txt_state is null or robots_txt_state ~ '^[A-Z_]{1,64}$'),
  page_fetch_state text check (page_fetch_state is null or page_fetch_state ~ '^[A-Z_]{1,64}$'),
  crawled_as text check (crawled_as is null or crawled_as ~ '^[A-Z_]{1,64}$'),
  last_crawl_time timestamptz,
  google_canonical text check (google_canonical is null or (google_canonical ~ '^https?://' and length(google_canonical) <= 2048)),
  user_canonical text check (user_canonical is null or (user_canonical ~ '^https?://' and length(user_canonical) <= 2048)),
  google_canonical_display text generated always as (audit_internal.mask_url(google_canonical)) stored,
  user_canonical_display text generated always as (audit_internal.mask_url(user_canonical)) stored,
  -- Compared on the raw values before masking; null when Google reported only one of them.
  canonical_match boolean,
  inspected_at timestamptz not null default now(),
  requested_by text not null check (length(btrim(requested_by)) > 0),
  last_error_code text check (last_error_code is null or last_error_code ~ '^[A-Z0-9_]{1,64}$'),
  last_error_at timestamptz,
  foreign key (project_id, organization_id) references public.projects (id, organization_id) on delete cascade,
  unique (project_id, page_key)
);

-- One row per inspection request sent to Google (successful or not), for the per-project daily quota.
create table public.gsc_inspection_usage (
  id bigint generated always as identity primary key,
  project_id uuid not null,
  organization_id uuid not null,
  used_at timestamptz not null default now(),
  foreign key (project_id, organization_id) references public.projects (id, organization_id) on delete cascade
);
create index gsc_inspection_usage_project_idx on public.gsc_inspection_usage (project_id, used_at);

alter table public.seo_settings enable row level security;
alter table public.seo_settings force row level security;
alter table public.gsc_url_inspections enable row level security;
alter table public.gsc_url_inspections force row level security;
alter table public.gsc_inspection_usage enable row level security;
alter table public.gsc_inspection_usage force row level security;

create policy "members read seo settings" on public.seo_settings for select to authenticated
  using (seo_internal.is_member(organization_id));
create policy "members read url inspections" on public.gsc_url_inspections for select to authenticated
  using (seo_internal.is_member(organization_id));
-- gsc_inspection_usage: no policy (service_role only).

revoke all on table public.seo_settings, public.gsc_url_inspections, public.gsc_inspection_usage from public, anon, authenticated;
revoke all on sequence public.gsc_inspection_usage_id_seq from public, anon, authenticated;
-- Not: updated_by.
grant select (project_id, organization_id, thresholds, updated_at) on public.seo_settings to authenticated;
-- Not: page_url, google_canonical, user_canonical (raw URLs), requested_by.
grant select (id, project_id, organization_id, page_key, property_url, page_url_display, verdict, coverage_state, indexing_state,
  robots_txt_state, page_fetch_state, crawled_as, last_crawl_time, google_canonical_display, user_canonical_display, canonical_match,
  inspected_at, last_error_code, last_error_at)
  on public.gsc_url_inspections to authenticated;

-- ---------------------------------------------------------------------------
-- Writers (service_role only)
-- ---------------------------------------------------------------------------

create function public.seo_save_settings(p_project_id uuid, p_thresholds jsonb, p_actor text)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  org uuid;
begin
  select organization_id into org from public.projects where id = p_project_id;
  if org is null then
    raise exception 'project not found' using errcode = 'P0002';
  end if;
  if not seo_internal.valid_thresholds(p_thresholds) then
    raise exception 'invalid thresholds' using errcode = '22023';
  end if;
  insert into public.seo_settings (project_id, organization_id, thresholds, updated_by, updated_at)
  values (p_project_id, org, p_thresholds, p_actor, now())
  on conflict (project_id) do update set thresholds = excluded.thresholds, updated_by = excluded.updated_by, updated_at = excluded.updated_at;
  return jsonb_build_object('thresholds', p_thresholds);
end;
$$;

-- Reserves one URL inspection for an active connection. A result younger than 24 hours (1 hour when forced) is served
-- from the cache without a request; otherwise at most 100 requests per project in 24 hours (IQ001). Google own limits
-- (2,000 per day and 600 per minute per property) are far above this.
create function public.seo_reserve_inspection(p_project_id uuid, p_page_key bytea, p_force boolean)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  connection_row public.gsc_connections%rowtype;
  cached timestamptz;
  max_age interval := interval '24 hours';
  used integer;
begin
  if p_force then
    max_age := interval '1 hour';
  end if;
  select * into connection_row from public.gsc_connections where project_id = p_project_id for update;
  if connection_row.id is null or connection_row.status <> 'active' then
    raise exception 'Search Console is not connected with a selected property' using errcode = 'SC001';
  end if;
  select inspected_at into cached from public.gsc_url_inspections
  where project_id = p_project_id and page_key = p_page_key and property_url = connection_row.property_url;
  if cached is not null and cached > now() - max_age then
    return jsonb_build_object('reserved', false, 'cached', true, 'inspected_at', cached);
  end if;
  select count(*) into used from public.gsc_inspection_usage where project_id = p_project_id and used_at > now() - interval '24 hours';
  if used >= 100 then
    raise exception 'URL inspection limit reached (100 per project in 24 hours)' using errcode = 'IQ001';
  end if;
  insert into public.gsc_inspection_usage (project_id, organization_id) values (p_project_id, connection_row.organization_id);
  return jsonb_build_object('reserved', true, 'cached', false, 'used', used + 1, 'limit', 100);
end;
$$;

create function public.seo_store_inspection(p_project_id uuid, p_page_key bytea, p_actor text, p_result jsonb)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  connection_row public.gsc_connections%rowtype;
begin
  select * into connection_row from public.gsc_connections where project_id = p_project_id;
  if connection_row.id is null or connection_row.status <> 'active' then
    raise exception 'Search Console is not connected with a selected property' using errcode = 'SC001';
  end if;
  insert into public.gsc_url_inspections (project_id, organization_id, page_key, property_url, page_url, verdict, coverage_state,
    indexing_state, robots_txt_state, page_fetch_state, crawled_as, last_crawl_time, google_canonical, user_canonical, canonical_match,
    inspected_at, requested_by, last_error_code, last_error_at)
  values (p_project_id, connection_row.organization_id, p_page_key, connection_row.property_url, p_result ->> 'page_url',
    p_result ->> 'verdict', p_result ->> 'coverage_state', p_result ->> 'indexing_state', p_result ->> 'robots_txt_state',
    p_result ->> 'page_fetch_state', p_result ->> 'crawled_as', (p_result ->> 'last_crawl_time')::timestamptz,
    p_result ->> 'google_canonical', p_result ->> 'user_canonical', (p_result ->> 'canonical_match')::boolean, now(), p_actor, null, null)
  on conflict (project_id, page_key) do update set property_url = excluded.property_url, page_url = excluded.page_url,
    verdict = excluded.verdict, coverage_state = excluded.coverage_state, indexing_state = excluded.indexing_state,
    robots_txt_state = excluded.robots_txt_state, page_fetch_state = excluded.page_fetch_state, crawled_as = excluded.crawled_as,
    last_crawl_time = excluded.last_crawl_time, google_canonical = excluded.google_canonical, user_canonical = excluded.user_canonical,
    canonical_match = excluded.canonical_match, inspected_at = excluded.inspected_at, requested_by = excluded.requested_by,
    last_error_code = null, last_error_at = null;
  return jsonb_build_object('stored', true);
end;
$$;

-- A failed refresh keeps the last result (if any) and records the error code.
create function public.seo_inspection_failed(p_project_id uuid, p_page_key bytea, p_code text)
returns void
language sql
set search_path = ''
as $$
  update public.gsc_url_inspections set last_error_code = p_code, last_error_at = now()
  where project_id = p_project_id and page_key = p_page_key;
$$;

revoke all on function public.seo_save_settings(uuid, jsonb, text), public.seo_reserve_inspection(uuid, bytea, boolean),
  public.seo_store_inspection(uuid, bytea, text, jsonb), public.seo_inspection_failed(uuid, bytea, text) from public, anon, authenticated;
grant execute on function public.seo_save_settings(uuid, jsonb, text), public.seo_reserve_inspection(uuid, bytea, boolean),
  public.seo_store_inspection(uuid, bytea, text, jsonb), public.seo_inspection_failed(uuid, bytea, text) to service_role;
