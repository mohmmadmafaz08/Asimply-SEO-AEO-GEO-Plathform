-- M5 (part 1): SEO Intelligence schema. Google Search Console connections, synchronization runs, observed search
-- performance, saved keywords, intent observations, content keyword candidates and versioned recommendations.
--
-- Security model (ADR 0005, docs/architecture/m5-seo-intelligence.md):
-- * Every table carries project_id and organization_id with a composite foreign key to projects, RLS enabled and
--   forced. Members read through the security-invoker seo_* RPCs (next migration) and explicit column allowlists.
-- * OAuth secrets never reach browser roles: refresh tokens are stored AES-256-GCM encrypted (key outside the
--   database, unique nonce per record) in columns no browser role can read; OAuth states are service-only.
-- * Raw Search Console page URLs are service-only; members read masked *_display columns (audit_internal.mask_url).
-- * Only service_role writes, except saved keywords (editors, under RLS).

create schema seo_internal;
revoke all on schema seo_internal from public;
grant usage on schema seo_internal to authenticated, service_role;

-- Saved keywords are written by members; their generated keyword_hash calls this pure SHA-256 wrapper (no table
-- access). The masking functions stay unexecutable by browser roles.
grant execute on function audit_internal.url_hash_of(text) to authenticated;

-- ---------------------------------------------------------------------------
-- Connections and OAuth
-- ---------------------------------------------------------------------------

-- One Search Console connection per project. status:
--   authorized       Google authorization stored, no property selected yet
--   active           a property is selected; synchronization is possible
--   reauth_required  Google refused the stored authorization (revoked or expired); the token was deleted
--   disconnected     disconnected by a member; the token was deleted and revoked at Google (best effort)
create table public.gsc_connections (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null unique,
  organization_id uuid not null,
  status text not null check (status in ('authorized', 'active', 'reauth_required', 'disconnected')),
  property_url text check (property_url is null or (length(property_url) between 1 and 2048
    and (property_url ~ '^https?://' or property_url ~ '^sc-domain:[a-z0-9.-]{1,253}$'))),
  property_type text check (property_type is null or property_type in ('domain', 'url_prefix')),
  permission_level text check (permission_level is null or permission_level in ('siteOwner', 'siteFullUser', 'siteRestrictedUser')),
  granted_scope text check (granted_scope is null or length(granted_scope) <= 500),
  refresh_token_ciphertext bytea,
  refresh_token_nonce bytea check (refresh_token_nonce is null or length(refresh_token_nonce) = 12),
  key_version smallint check (key_version is null or key_version between 1 and 100),
  connected_by text not null check (length(btrim(connected_by)) > 0),
  connected_at timestamptz not null default now(),
  property_selected_at timestamptz,
  last_sync_at timestamptz,
  last_error_code text check (last_error_code is null or last_error_code ~ '^[A-Z0-9_]{1,64}$'),
  last_error_at timestamptz,
  disconnected_at timestamptz,
  updated_at timestamptz not null default now(),
  foreign key (project_id, organization_id) references public.projects (id, organization_id) on delete cascade,
  unique (id, project_id, organization_id),
  constraint gsc_connections_token_pair check ((refresh_token_ciphertext is null) = (refresh_token_nonce is null)
    and (refresh_token_ciphertext is null) = (key_version is null)),
  constraint gsc_connections_property_pair check ((property_url is null) = (property_type is null)
    and (property_url is null) = (permission_level is null)),
  constraint gsc_connections_active check (status <> 'active' or (property_url is not null and refresh_token_ciphertext is not null)),
  constraint gsc_connections_authorized check (status <> 'authorized' or refresh_token_ciphertext is not null),
  constraint gsc_connections_no_token check (status not in ('disconnected', 'reauth_required') or refresh_token_ciphertext is null),
  constraint gsc_connections_disconnected check ((status = 'disconnected') = (disconnected_at is not null))
);

-- Pending authorizations (10 minutes, single use). The state is stored only as a SHA-256 hash; the PKCE verifier is
-- deleted when the state is consumed. Service-only: no browser role has any privilege on this table.
create table public.gsc_oauth_states (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null,
  organization_id uuid not null,
  user_id text not null check (length(btrim(user_id)) > 0),
  state_hash bytea not null unique check (length(state_hash) = 32),
  code_verifier text not null check (code_verifier ~ '^[A-Za-z0-9._~-]{43,128}$'),
  redirect_uri text not null check (redirect_uri ~ '^https?://' and length(redirect_uri) <= 500),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  foreign key (project_id, organization_id) references public.projects (id, organization_id) on delete cascade,
  constraint gsc_oauth_states_expiry check (expires_at > created_at and expires_at <= created_at + interval '15 minutes')
);
create index gsc_oauth_states_expires_idx on public.gsc_oauth_states (expires_at);

-- ---------------------------------------------------------------------------
-- Synchronization
-- ---------------------------------------------------------------------------

create table public.gsc_sync_runs (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null,
  organization_id uuid not null,
  connection_id uuid not null,
  trigger text not null check (trigger in ('initial', 'manual')),
  status text not null default 'queued' check (status in ('queued', 'running', 'succeeded', 'failed')),
  requested_by text not null check (length(btrim(requested_by)) > 0),
  range_start date,
  range_end date,
  requests_made integer not null default 0 check (requests_made >= 0),
  rows_written integer not null default 0 check (rows_written >= 0),
  error_code text check (error_code is null or error_code ~ '^[A-Z0-9_]{1,64}$'),
  error_message text check (error_message is null or length(error_message) <= 500),
  created_at timestamptz not null default now(),
  started_at timestamptz,
  heartbeat_at timestamptz,
  finished_at timestamptz,
  foreign key (connection_id, project_id, organization_id)
    references public.gsc_connections (id, project_id, organization_id) on delete cascade,
  constraint gsc_sync_runs_range check (range_start is null or range_end is null or range_start <= range_end),
  constraint gsc_sync_runs_finished check ((status in ('succeeded', 'failed')) = (finished_at is not null)),
  constraint gsc_sync_runs_failure check (status <> 'failed' or error_code is not null)
);
create unique index gsc_sync_runs_one_active_per_project on public.gsc_sync_runs (project_id) where status in ('queued', 'running');
create index gsc_sync_runs_project_created_idx on public.gsc_sync_runs (project_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Observations (Search Console, final data only)
-- ---------------------------------------------------------------------------

-- Property totals per day (dimension "date", aggregation by property): the only source of property-level clicks,
-- impressions, CTR and position. Days Google returns no row for are absent here and recorded in gsc_fetched_days.
create table public.gsc_daily_totals (
  project_id uuid not null,
  organization_id uuid not null,
  search_type text not null check (search_type in ('web', 'image', 'video', 'news')),
  date date not null,
  clicks bigint not null check (clicks >= 0),
  impressions bigint not null check (impressions >= 0),
  position numeric(10, 4) check (position is null or position >= 1),
  fetched_at timestamptz not null default now(),
  primary key (project_id, search_type, date),
  foreign key (project_id, organization_id) references public.projects (id, organization_id) on delete cascade
);

-- Rows per day and dimension. key is the query, page URL, country (ISO 3166-1 alpha-3) or device; for query_page,
-- key is the query and key2 the page. Raw values stay service-only; members read key_display / key2_display.
-- page_key_hash: sha256 of the page URL normalized like the crawler does (matches analysis_pages.url_key_hash);
-- null when the URL could not be normalized (then it is never matched to an audited page).
create table public.gsc_dimension_daily (
  id bigint generated always as identity primary key,
  project_id uuid not null,
  organization_id uuid not null,
  search_type text not null check (search_type in ('web', 'image', 'video', 'news')),
  dimension text not null check (dimension in ('query', 'page', 'country', 'device', 'query_page')),
  date date not null,
  key text not null check (length(key) between 1 and 2048),
  key2 text check (key2 is null or length(key2) between 1 and 2048),
  key_hash bytea generated always as (audit_internal.url_hash_of(key)) stored,
  key2_hash bytea generated always as (audit_internal.url_hash_of(coalesce(key2, ''))) stored,
  page_key_hash bytea check (page_key_hash is null or length(page_key_hash) = 32),
  key_display text generated always as (
    case when dimension = 'page' then audit_internal.mask_url(key) else left(key, 2048) end) stored,
  key2_display text generated always as (audit_internal.mask_url(key2)) stored,
  clicks bigint not null check (clicks >= 0),
  impressions bigint not null check (impressions >= 0),
  position numeric(10, 4) check (position is null or position >= 1),
  fetched_at timestamptz not null default now(),
  foreign key (project_id, organization_id) references public.projects (id, organization_id) on delete cascade,
  constraint gsc_dimension_daily_key2 check ((dimension = 'query_page') = (key2 is not null)),
  constraint gsc_dimension_daily_page_hash check (page_key_hash is null or dimension in ('page', 'query_page')),
  unique (project_id, search_type, dimension, date, key_hash, key2_hash)
);
create index gsc_dimension_daily_range_idx on public.gsc_dimension_daily (project_id, search_type, dimension, date);
create index gsc_dimension_daily_page_idx on public.gsc_dimension_daily (project_id, search_type, page_key_hash, date)
  where page_key_hash is not null;
create index gsc_dimension_daily_key_idx on public.gsc_dimension_daily (project_id, search_type, dimension, key_hash, date);

-- Which days were fetched, per dimension set: a day absent here was never fetched (unavailable, never zero); a day
-- present with rows = 0 was fetched and Google returned no data for it. truncated: the request window hit the row
-- cap, so rows of these days may be incomplete (Google also returns only its top rows).
create table public.gsc_fetched_days (
  project_id uuid not null,
  organization_id uuid not null,
  search_type text not null check (search_type in ('web', 'image', 'video', 'news')),
  dimension_set text not null check (dimension_set in ('date', 'query', 'page', 'country', 'device', 'query_page')),
  date date not null,
  rows integer not null check (rows >= 0),
  truncated boolean not null default false,
  fetched_at timestamptz not null default now(),
  primary key (project_id, search_type, dimension_set, date),
  foreign key (project_id, organization_id) references public.projects (id, organization_id) on delete cascade
);

-- ---------------------------------------------------------------------------
-- Keywords, intent, content candidates
-- ---------------------------------------------------------------------------

-- Saved keywords (watchlist). The keyword is stored normalized (lower case, single spaces), which the check enforces.
create table public.seo_saved_keywords (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null,
  organization_id uuid not null,
  keyword text not null check (length(keyword) between 1 and 200
    and keyword = lower(btrim(regexp_replace(keyword, '\s+', ' ', 'g')))),
  keyword_hash bytea generated always as (audit_internal.url_hash_of(keyword)) stored,
  source text not null check (source in ('search_console', 'content', 'manual')),
  tags text[] not null default '{}' check (cardinality(tags) <= 10
    and array_to_string(tags, '|') ~ '^([a-z0-9][a-z0-9 _-]{0,29}(\|[a-z0-9][a-z0-9 _-]{0,29})*)?$'),
  created_by text not null default (auth.jwt() ->> 'sub') check (length(btrim(created_by)) > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (project_id, organization_id) references public.projects (id, organization_id) on delete cascade,
  unique (project_id, keyword)
);

-- Inferred intent (deterministic classifier, never provider data). signals: [{kind, value}] that led to it.
create table public.seo_keyword_intents (
  project_id uuid not null,
  organization_id uuid not null,
  keyword text not null check (length(keyword) between 1 and 500),
  keyword_hash bytea generated always as (audit_internal.url_hash_of(keyword)) stored,
  intent text not null check (intent in ('informational', 'navigational', 'commercial', 'transactional', 'mixed', 'unknown')),
  signals jsonb not null default '[]' check (jsonb_typeof(signals) = 'array' and jsonb_array_length(signals) <= 20),
  classifier_version text not null check (classifier_version ~ '^intent-v[0-9]{1,3}$'),
  classified_at timestamptz not null default now(),
  primary key (project_id, keyword_hash),
  foreign key (project_id, organization_id) references public.projects (id, organization_id) on delete cascade
);

-- Candidate phrases from stored page signals of one audit run (titles, meta descriptions, headings; page bodies are
-- not stored). occurrences: {title, description, h1, subheading} counts. page_ids: up to 20 analysis_pages ids.
create table public.seo_content_candidates (
  id bigint generated always as identity primary key,
  project_id uuid not null,
  organization_id uuid not null,
  run_id uuid not null,
  phrase text not null check (length(phrase) between 2 and 200),
  phrase_hash bytea generated always as (audit_internal.url_hash_of(phrase)) stored,
  page_count integer not null check (page_count >= 1),
  occurrences jsonb not null check (jsonb_typeof(occurrences) = 'object'),
  page_ids uuid[] not null default '{}' check (cardinality(page_ids) <= 20),
  business_terms text[] not null default '{}' check (cardinality(business_terms) <= 10),
  relevance text not null check (relevance in ('business_match', 'repeated_theme', 'single_page')),
  extractor_version text not null check (extractor_version ~ '^content-v[0-9]{1,3}$'),
  created_at timestamptz not null default now(),
  foreign key (run_id, project_id, organization_id)
    references public.analysis_runs (id, project_id, organization_id) on delete cascade,
  unique (project_id, phrase_hash)
);

-- ---------------------------------------------------------------------------
-- Recommendations
-- ---------------------------------------------------------------------------

-- Deterministic, versioned recommendations. fingerprint = sha256(type | subject), stable across generations, so a
-- future Action Plan can reference a recommendation by id. A recommendation not produced by the latest generation
-- becomes no_longer_detected (never deleted by the engine). Text never contains a page URL; the page is referenced
-- by subject_page (service-only) and subject_page_display (masked).
create table public.seo_recommendations (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null,
  organization_id uuid not null,
  fingerprint bytea not null check (length(fingerprint) = 32),
  type text not null check (type in ('low_ctr', 'near_first_page', 'declining_performance', 'metadata_alignment',
    'possible_overlap', 'weak_metadata', 'technical_issue_with_demand', 'intent_mismatch', 'topic_coverage')),
  engine_version text not null check (engine_version ~ '^seo-v[0-9]{1,3}$'),
  status text not null default 'open' check (status in ('open', 'no_longer_detected')),
  priority text not null check (priority in ('high', 'medium', 'low')),
  priority_basis text not null check (length(priority_basis) between 1 and 300),
  subject_kind text not null check (subject_kind in ('query', 'page', 'query_page', 'topic')),
  subject_query text check (subject_query is null or length(subject_query) between 1 and 500),
  subject_topic text check (subject_topic is null or length(subject_topic) between 1 and 200),
  subject_page text check (subject_page is null or (subject_page ~ '^https?://' and length(subject_page) <= 2048)),
  subject_page_key_hash bytea check (subject_page_key_hash is null or length(subject_page_key_hash) = 32),
  subject_page_display text generated always as (audit_internal.mask_url(subject_page)) stored,
  audit_page_id uuid,
  title text not null check (length(title) between 1 and 200),
  explanation text not null check (length(explanation) between 1 and 1000),
  next_action text not null check (length(next_action) between 1 and 500),
  limitations text[] not null default '{}' check (cardinality(limitations) <= 6),
  evidence jsonb not null default '{}' check (jsonb_typeof(evidence) = 'object'),
  evidence_display jsonb generated always as (audit_internal.mask_jsonb(evidence, 0)) stored,
  sources text[] not null check (cardinality(sources) between 1 and 5
    and sources <@ array['search_console', 'website_audit', 'business_context', 'intent_inference', 'content_candidates']),
  period_start date,
  period_end date,
  compare_start date,
  compare_end date,
  first_detected_at timestamptz not null default now(),
  last_detected_at timestamptz not null default now(),
  foreign key (project_id, organization_id) references public.projects (id, organization_id) on delete cascade,
  unique (project_id, fingerprint),
  constraint seo_recommendations_period check ((period_start is null) = (period_end is null)
    and (period_start is null or period_start <= period_end))
);
create index seo_recommendations_list_idx on public.seo_recommendations (project_id, status, priority, type);
create index seo_recommendations_page_idx on public.seo_recommendations (project_id, subject_page_key_hash)
  where subject_page_key_hash is not null;

-- What the latest generation used. One row per project.
create table public.seo_insight_state (
  project_id uuid primary key,
  organization_id uuid not null,
  engine_version text not null,
  classifier_version text not null,
  extractor_version text not null,
  generated_at timestamptz not null default now(),
  audit_run_id uuid,
  search_console_included boolean not null,
  period_start date,
  period_end date,
  compare_start date,
  compare_end date,
  recommendations_open integer not null check (recommendations_open >= 0),
  candidates integer not null check (candidates >= 0),
  foreign key (project_id, organization_id) references public.projects (id, organization_id) on delete cascade
);

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------

alter table public.gsc_connections enable row level security;
alter table public.gsc_connections force row level security;
alter table public.gsc_oauth_states enable row level security;
alter table public.gsc_oauth_states force row level security;
alter table public.gsc_sync_runs enable row level security;
alter table public.gsc_sync_runs force row level security;
alter table public.gsc_daily_totals enable row level security;
alter table public.gsc_daily_totals force row level security;
alter table public.gsc_dimension_daily enable row level security;
alter table public.gsc_dimension_daily force row level security;
alter table public.gsc_fetched_days enable row level security;
alter table public.gsc_fetched_days force row level security;
alter table public.seo_saved_keywords enable row level security;
alter table public.seo_saved_keywords force row level security;
alter table public.seo_keyword_intents enable row level security;
alter table public.seo_keyword_intents force row level security;
alter table public.seo_content_candidates enable row level security;
alter table public.seo_content_candidates force row level security;
alter table public.seo_recommendations enable row level security;
alter table public.seo_recommendations force row level security;
alter table public.seo_insight_state enable row level security;
alter table public.seo_insight_state force row level security;

-- Members read their organization's rows (gsc_oauth_states has no policy: nobody but service_role).
create function seo_internal.is_member(p_organization_id uuid)
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (select 1 from public.organization_members as member
                 where member.organization_id = p_organization_id and member.user_id = (select auth.jwt() ->> 'sub'));
$$;

create function seo_internal.is_editor(p_organization_id uuid)
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (select 1 from public.organization_members as member
                 where member.organization_id = p_organization_id and member.user_id = (select auth.jwt() ->> 'sub')
                   and member.role in ('owner', 'admin', 'editor'));
$$;
revoke all on function seo_internal.is_member(uuid), seo_internal.is_editor(uuid) from public, anon;
grant execute on function seo_internal.is_member(uuid), seo_internal.is_editor(uuid) to authenticated, service_role;

create policy "members read search console connections" on public.gsc_connections for select to authenticated
  using (seo_internal.is_member(organization_id));
create policy "members read search console sync runs" on public.gsc_sync_runs for select to authenticated
  using (seo_internal.is_member(organization_id));
create policy "members read search console totals" on public.gsc_daily_totals for select to authenticated
  using (seo_internal.is_member(organization_id));
create policy "members read search console rows" on public.gsc_dimension_daily for select to authenticated
  using (seo_internal.is_member(organization_id));
create policy "members read search console coverage" on public.gsc_fetched_days for select to authenticated
  using (seo_internal.is_member(organization_id));
create policy "members read keyword intents" on public.seo_keyword_intents for select to authenticated
  using (seo_internal.is_member(organization_id));
create policy "members read content candidates" on public.seo_content_candidates for select to authenticated
  using (seo_internal.is_member(organization_id));
create policy "members read recommendations" on public.seo_recommendations for select to authenticated
  using (seo_internal.is_member(organization_id));
create policy "members read insight state" on public.seo_insight_state for select to authenticated
  using (seo_internal.is_member(organization_id));

create policy "members read saved keywords" on public.seo_saved_keywords for select to authenticated
  using (seo_internal.is_member(organization_id));
create policy "editors save keywords" on public.seo_saved_keywords for insert to authenticated
  with check (seo_internal.is_editor(organization_id) and created_by = (select auth.jwt() ->> 'sub'));
create policy "editors tag saved keywords" on public.seo_saved_keywords for update to authenticated
  using (seo_internal.is_editor(organization_id)) with check (seo_internal.is_editor(organization_id));
create policy "editors remove saved keywords" on public.seo_saved_keywords for delete to authenticated
  using (seo_internal.is_editor(organization_id));

create function seo_internal.touch_saved_keyword()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := clock_timestamp();
  return new;
end;
$$;
revoke all on function seo_internal.touch_saved_keyword() from public, anon, authenticated, service_role;
create trigger touch_saved_keyword before update on public.seo_saved_keywords
  for each row execute function seo_internal.touch_saved_keyword();

-- ---------------------------------------------------------------------------
-- Column allowlists (browser role: authenticated; anon has nothing)
-- ---------------------------------------------------------------------------

revoke all on table public.gsc_connections, public.gsc_oauth_states, public.gsc_sync_runs, public.gsc_daily_totals,
  public.gsc_dimension_daily, public.gsc_fetched_days, public.seo_saved_keywords, public.seo_keyword_intents,
  public.seo_content_candidates, public.seo_recommendations, public.seo_insight_state
  from public, anon, authenticated;

-- Not: refresh_token_ciphertext, refresh_token_nonce, key_version, granted_scope, connected_by.
grant select (id, project_id, organization_id, status, property_url, property_type, permission_level, connected_at,
  property_selected_at, last_sync_at, last_error_code, last_error_at, disconnected_at, updated_at)
  on public.gsc_connections to authenticated;
grant select (id, project_id, organization_id, connection_id, trigger, status, range_start, range_end, requests_made, rows_written,
  error_code, error_message, created_at, started_at, heartbeat_at, finished_at)
  on public.gsc_sync_runs to authenticated;
grant select (project_id, organization_id, search_type, date, clicks, impressions, position, fetched_at)
  on public.gsc_daily_totals to authenticated;
-- Not: key, key2 (raw page URLs).
grant select (id, project_id, organization_id, search_type, dimension, date, key_hash, key2_hash, page_key_hash, key_display,
  key2_display, clicks, impressions, position, fetched_at)
  on public.gsc_dimension_daily to authenticated;
grant select (project_id, organization_id, search_type, dimension_set, date, rows, truncated, fetched_at)
  on public.gsc_fetched_days to authenticated;
grant select (id, project_id, organization_id, keyword, keyword_hash, source, tags, created_by, created_at, updated_at)
  on public.seo_saved_keywords to authenticated;
grant insert (project_id, organization_id, keyword, source, tags) on public.seo_saved_keywords to authenticated;
grant update (tags) on public.seo_saved_keywords to authenticated;
grant delete on public.seo_saved_keywords to authenticated;
grant select (project_id, organization_id, keyword, keyword_hash, intent, signals, classifier_version, classified_at)
  on public.seo_keyword_intents to authenticated;
grant select (id, project_id, organization_id, run_id, phrase, phrase_hash, page_count, occurrences, page_ids, business_terms,
  relevance, extractor_version, created_at)
  on public.seo_content_candidates to authenticated;
-- Not: subject_page (raw URL), evidence (raw).
grant select (id, project_id, organization_id, fingerprint, type, engine_version, status, priority, priority_basis, subject_kind,
  subject_query, subject_topic, subject_page_key_hash, subject_page_display, audit_page_id, title, explanation, next_action,
  limitations, evidence_display, sources, period_start, period_end, compare_start, compare_end, first_detected_at, last_detected_at)
  on public.seo_recommendations to authenticated;
grant select (project_id, organization_id, engine_version, classifier_version, extractor_version, generated_at, audit_run_id,
  search_console_included, period_start, period_end, compare_start, compare_end, recommendations_open, candidates)
  on public.seo_insight_state to authenticated;

-- ---------------------------------------------------------------------------
-- Writer functions (service_role only; Edge Functions and the Inngest worker)
-- ---------------------------------------------------------------------------

-- Consumes a pending authorization exactly once: deleted whether it is valid or not, so a state is never replayed.
create function public.seo_consume_oauth_state(p_state_hash bytea, p_user_id text)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  row_found public.gsc_oauth_states%rowtype;
begin
  delete from public.gsc_oauth_states where expires_at < now() - interval '1 day';
  delete from public.gsc_oauth_states where state_hash = p_state_hash returning * into row_found;
  if row_found.id is null then
    return jsonb_build_object('status', 'unknown');
  end if;
  if row_found.expires_at < now() then
    return jsonb_build_object('status', 'expired');
  end if;
  if row_found.user_id is distinct from p_user_id then
    return jsonb_build_object('status', 'other_user');
  end if;
  return jsonb_build_object('status', 'ok', 'project_id', row_found.project_id, 'organization_id', row_found.organization_id,
    'code_verifier', row_found.code_verifier, 'redirect_uri', row_found.redirect_uri);
end;
$$;

-- Creates a synchronization run, or returns the project's active one. Limits: an active connection with a property,
-- at most 12 runs per project in 24 hours (SL001). Role checks happen in the Edge Function before this call.
create function public.seo_create_sync_run(p_project_id uuid, p_actor text, p_trigger text)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  connection_row public.gsc_connections%rowtype;
  existing uuid;
  created uuid;
begin
  select * into connection_row from public.gsc_connections where project_id = p_project_id for update;
  if connection_row.id is null or connection_row.status <> 'active' then
    raise exception 'Search Console is not connected with a selected property' using errcode = 'SC001';
  end if;
  select id into existing from public.gsc_sync_runs where project_id = p_project_id and status in ('queued', 'running');
  if existing is not null then
    return jsonb_build_object('run_id', existing, 'created', false);
  end if;
  if (select count(*) from public.gsc_sync_runs where project_id = p_project_id and created_at > now() - interval '24 hours') >= 12 then
    raise exception 'Search Console synchronization limit reached (12 per project in 24 hours)' using errcode = 'SL001';
  end if;
  insert into public.gsc_sync_runs (project_id, organization_id, connection_id, trigger, requested_by)
  values (p_project_id, connection_row.organization_id, connection_row.id, p_trigger, p_actor)
  returning id into created;
  return jsonb_build_object('run_id', created, 'created', true);
end;
$$;

-- Disconnect: deletes the stored authorization, ends any active synchronization and optionally deletes every
-- collected Search Console observation of the project (and what was derived from it).
create function public.seo_disconnect(p_project_id uuid, p_delete_data boolean)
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
    delete from public.gsc_dimension_daily where project_id = p_project_id;
    get diagnostics deleted_rows = row_count;
    delete from public.gsc_daily_totals where project_id = p_project_id;
    delete from public.gsc_fetched_days where project_id = p_project_id;
    delete from public.seo_keyword_intents where project_id = p_project_id;
    delete from public.seo_recommendations where project_id = p_project_id and 'search_console' = any (sources);
    delete from public.seo_insight_state where project_id = p_project_id;
  end if;
  return jsonb_build_object('status', 'disconnected', 'data_deleted', p_delete_data, 'rows_deleted', deleted_rows);
end;
$$;

revoke all on function public.seo_consume_oauth_state(bytea, text), public.seo_create_sync_run(uuid, text, text),
  public.seo_disconnect(uuid, boolean) from public, anon, authenticated;
grant execute on function public.seo_consume_oauth_state(bytea, text), public.seo_create_sync_run(uuid, text, text),
  public.seo_disconnect(uuid, boolean) to service_role;
