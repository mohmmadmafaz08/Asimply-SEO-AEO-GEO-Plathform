-- M4.1 (schema): multi-page crawl runs, frontier, page intelligence, budget reservations,
-- site-level findings and summaries. Additive and backward compatible: M2/M3 rows stay
-- valid, new columns are NULL for them ("not collected for this run").
--
-- Security model (same as M2): every table carries run_id, project_id and organization_id
-- with a composite foreign key to analysis_runs; RLS is enabled and forced; organization
-- members may SELECT; only the service role writes, through the functions in the next
-- migration. No raw HTML or page body is stored (decision of 2026-11-30).

-- ---------------------------------------------------------------------------
-- Existing tables
-- ---------------------------------------------------------------------------

alter table public.analysis_runs
  add column pages_total integer check (pages_total is null or pages_total >= 0),
  add column pages_failed integer not null default 0 check (pages_failed >= 0),
  add column pages_skipped integer not null default 0 check (pages_skipped >= 0),
  add column partial boolean not null default false,
  add column engine_version text not null default 'v1' check (engine_version ~ '^v[0-9]{1,3}$'),
  add column robots_status text check (robots_status is null or robots_status in ('found', 'not_found', 'error')),
  add column sitemap_urls_found integer check (sitemap_urls_found is null or sitemap_urls_found >= 0);

alter table public.analysis_runs drop constraint analysis_runs_stage_check;
alter table public.analysis_runs add constraint analysis_runs_stage_check check (stage in (
  'queued', 'discovering', 'fetching', 'analysing', 'verifying_links', 'aggregating', 'saving', 'completed', 'failed'
));
alter table public.analysis_runs drop constraint analysis_runs_status_stage;
alter table public.analysis_runs add constraint analysis_runs_status_stage check (
  (status = 'queued' and stage = 'queued')
  or (status = 'running' and stage in ('discovering', 'fetching', 'analysing', 'verifying_links', 'aggregating', 'saving'))
  or (status = 'succeeded' and stage = 'completed')
  or (status = 'failed' and stage = 'failed')
);

alter table public.organization_usage_limits
  add column max_site_runs_per_day integer check (max_site_runs_per_day is null or max_site_runs_per_day >= 0),
  add column max_pages_per_site_run integer
    check (max_pages_per_site_run is null or max_pages_per_site_run between 1 and 500);

-- Signal families a page step can report, each as collected / unavailable / not_checked.
-- A family absent from the object was not part of that run's engine.
create or replace function app_private.valid_signal_status(p_status jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select jsonb_typeof(p_status) = 'object' and not exists (
    select 1 from jsonb_each_text(p_status) as entry
    where entry.key not in ('rendered_head', 'source_head', 'response_headers', 'redirects', 'headings',
                            'links', 'images', 'structured_data', 'questions', 'entities', 'content')
       or entry.value not in ('collected', 'unavailable', 'not_checked')
  );
$$;
revoke all on function app_private.valid_signal_status(jsonb) from public, anon, authenticated;
grant execute on function app_private.valid_signal_status(jsonb) to service_role;

alter table public.analysis_pages
  add column normalized_url text
    check (normalized_url is null or (normalized_url ~ '^https?://' and length(normalized_url) <= 2048)),
  add column url_hash bytea check (url_hash is null or length(url_hash) = 32),
  add column depth smallint check (depth is null or depth between 0 and 100),
  add column source text check (source is null or source in ('seed', 'sitemap', 'link', 'redirect')),
  add column fetch_status text check (fetch_status is null or fetch_status in ('fetched', 'failed')),
  add column fetch_error_code text check (fetch_error_code is null or fetch_error_code ~ '^[A-Z0-9_]{1,64}$'),
  add column redirect_chain jsonb
    check (redirect_chain is null or (jsonb_typeof(redirect_chain) = 'array' and jsonb_array_length(redirect_chain) <= 10)),
  add column canonical_url text
    check (canonical_url is null or (canonical_url ~ '^https?://' and length(canonical_url) <= 2048)),
  add column canonical_kind text
    check (canonical_kind is null or canonical_kind in ('self', 'other', 'missing', 'multiple', 'invalid')),
  add column meta_robots text check (meta_robots is null or length(meta_robots) <= 500),
  add column x_robots_tag text check (x_robots_tag is null or length(x_robots_tag) <= 500),
  add column indexability text check (indexability is null or indexability in ('indexable', 'non_indexable', 'unknown')),
  add column indexability_reasons text[] check (indexability_reasons is null or cardinality(indexability_reasons) <= 20),
  add column lang text check (lang is null or length(lang) <= 35),
  add column hreflang jsonb
    check (hreflang is null or (jsonb_typeof(hreflang) = 'array' and jsonb_array_length(hreflang) <= 200)),
  add column h1_count smallint check (h1_count is null or h1_count >= 0),
  add column content_hash bytea check (content_hash is null or length(content_hash) = 32),
  add column simhash bigint,
  add column structured_data_types text[]
    check (structured_data_types is null or cardinality(structured_data_types) <= 50),
  add column inlinks_internal integer not null default 0 check (inlinks_internal >= 0),
  add column social jsonb check (social is null or jsonb_typeof(social) = 'object'),
  add column head_source jsonb check (head_source is null or jsonb_typeof(head_source) = 'object'),
  add column head_source_differs text[] check (head_source_differs is null or cardinality(head_source_differs) <= 20),
  add column content_stats jsonb check (content_stats is null or jsonb_typeof(content_stats) = 'object'),
  add column signal_status jsonb check (signal_status is null or app_private.valid_signal_status(signal_status));

create unique index analysis_pages_run_url_hash_key on public.analysis_pages (run_id, url_hash)
  where url_hash is not null;
create index analysis_pages_run_url_idx on public.analysis_pages (run_id, normalized_url, id);
create index analysis_pages_run_status_idx on public.analysis_pages (run_id, http_status, id);
create index analysis_pages_run_indexability_idx on public.analysis_pages (run_id, indexability, id);
create index analysis_pages_run_content_hash_idx on public.analysis_pages (run_id, content_hash)
  where content_hash is not null;

-- Findings: site scope, comparable fingerprints, sortable severity.
alter table public.analysis_findings
  add column scope text not null default 'page' check (scope in ('page', 'site')),
  add column subject text check (subject is null or length(subject) <= 500),
  add column fingerprint bytea check (fingerprint is null or length(fingerprint) = 32),
  add column severity_rank smallint generated always as (
    case severity when 'critical' then 1 when 'high' then 2 when 'medium' then 3 else 4 end
  ) stored;
alter table public.analysis_findings alter column page_id drop not null;
alter table public.analysis_findings add constraint analysis_findings_scope_page
  check ((scope = 'page') = (page_id is not null));
alter table public.analysis_findings drop constraint analysis_findings_category_check;
alter table public.analysis_findings add constraint analysis_findings_category_check check (category in (
  'availability', 'metadata', 'headings', 'links', 'content', 'indexability', 'canonical', 'structured_data',
  'international'
));

-- Fingerprint = sha256(rule_id | page url | subject). Filled on insert when the writer did
-- not supply one, so the M2 writer keeps working unchanged.
create or replace function app_private.set_finding_fingerprint()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.fingerprint is null then
    new.fingerprint := sha256(convert_to(
      new.rule_id || '|'
      || coalesce((select page.url from public.analysis_pages as page where page.id = new.page_id), '') || '|'
      || coalesce(new.subject, ''),
      'UTF8'));
  end if;
  return new;
end;
$$;
revoke all on function app_private.set_finding_fingerprint() from public, anon, authenticated, service_role;
create trigger set_finding_fingerprint
  before insert on public.analysis_findings
  for each row execute function app_private.set_finding_fingerprint();

update public.analysis_findings as finding
set fingerprint = sha256(convert_to(finding.rule_id || '|' || page.url || '|', 'UTF8'))
from public.analysis_pages as page
where page.id = finding.page_id and finding.fingerprint is null;

alter table public.analysis_findings alter column fingerprint set not null;
alter table public.analysis_findings drop constraint analysis_findings_run_id_page_id_rule_id_key;
alter table public.analysis_findings add constraint analysis_findings_run_fingerprint_key unique (run_id, fingerprint);
alter table public.analysis_findings add constraint analysis_findings_id_run_key unique (id, run_id);
create index analysis_findings_run_rank_idx on public.analysis_findings (run_id, severity_rank, title, id);
create index analysis_findings_run_category_idx on public.analysis_findings (run_id, category, severity_rank, id);
create index analysis_findings_run_page_idx on public.analysis_findings (run_id, page_id);
create index analysis_findings_project_fingerprint_idx on public.analysis_findings (project_id, fingerprint);

-- ---------------------------------------------------------------------------
-- New tables
-- ---------------------------------------------------------------------------

create table public.analysis_crawl_configs (
  run_id uuid primary key,
  project_id uuid not null,
  organization_id uuid not null,
  max_pages integer not null check (max_pages between 1 and 500),
  max_depth smallint not null check (max_depth between 0 and 10),
  crawl_delay_ms integer not null default 1000 check (crawl_delay_ms between 1000 and 60000),
  link_check_limit integer not null default 200 check (link_check_limit between 0 and 1000),
  sitemap_file_limit smallint not null default 10 check (sitemap_file_limit between 0 and 50),
  max_frontier_urls integer not null default 5000 check (max_frontier_urls between 1 and 50000),
  created_at timestamptz not null default now(),
  foreign key (run_id, project_id, organization_id)
    references public.analysis_runs (id, project_id, organization_id) on delete cascade
);

-- Provider requests set aside for a run at creation. Active reservations count against the
-- organization's budget until the run finishes; then only recorded usage counts.
create table public.crawl_budget_reservations (
  run_id uuid primary key,
  project_id uuid not null,
  organization_id uuid not null,
  provider text not null default 'firecrawl' check (provider in ('firecrawl')),
  reserved integer not null check (reserved > 0),
  requests_issued integer not null default 0 check (requests_issued >= 0),
  status text not null default 'active' check (status in ('active', 'released')),
  created_at timestamptz not null default now(),
  released_at timestamptz,
  constraint crawl_budget_reservations_issued check (requests_issued <= reserved),
  constraint crawl_budget_reservations_released check ((status = 'released') = (released_at is not null)),
  foreign key (run_id, project_id, organization_id)
    references public.analysis_runs (id, project_id, organization_id) on delete cascade
);
create index crawl_budget_reservations_active_idx on public.crawl_budget_reservations (organization_id, provider)
  where status = 'active';

-- Frontier and per-URL decision log.
create table public.analysis_crawl_urls (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity,
  run_id uuid not null,
  project_id uuid not null,
  organization_id uuid not null,
  url text not null check (url ~ '^https?://' and length(url) <= 2048),
  normalized_url text not null check (normalized_url ~ '^https?://' and length(normalized_url) <= 2048),
  url_hash bytea not null check (length(url_hash) = 32),
  source text not null check (source in ('seed', 'sitemap', 'link', 'redirect')),
  depth smallint not null check (depth between 0 and 100),
  status text not null default 'pending' check (status in ('pending', 'leased', 'fetched', 'failed', 'skipped')),
  skip_reason text check (skip_reason is null or skip_reason in (
    'robots', 'out_of_scope', 'depth', 'limit', 'budget', 'non_html', 'duplicate_redirect'
  )),
  attempts smallint not null default 0 check (attempts between 0 and 3),
  lease_until timestamptz,
  last_error_code text check (last_error_code is null or last_error_code ~ '^[A-Z0-9_]{1,64}$'),
  discovered_from_page_id uuid,
  page_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint analysis_crawl_urls_skip check ((status = 'skipped') = (skip_reason is not null)),
  constraint analysis_crawl_urls_lease check ((status = 'leased') = (lease_until is not null)),
  constraint analysis_crawl_urls_fetched check (status <> 'fetched' or page_id is not null),
  foreign key (run_id, project_id, organization_id)
    references public.analysis_runs (id, project_id, organization_id) on delete cascade,
  foreign key (discovered_from_page_id, run_id) references public.analysis_pages (id, run_id),
  foreign key (page_id, run_id) references public.analysis_pages (id, run_id),
  unique (run_id, url_hash)
);
create index analysis_crawl_urls_claim_idx on public.analysis_crawl_urls (run_id, status, depth, seq);
create index analysis_crawl_urls_lease_idx on public.analysis_crawl_urls (lease_until) where status = 'leased';

create table public.analysis_page_links (
  id bigint generated always as identity primary key,
  run_id uuid not null,
  project_id uuid not null,
  organization_id uuid not null,
  page_id uuid not null,
  to_url text not null check (to_url ~ '^https?://' and length(to_url) <= 2048),
  to_url_hash bytea not null check (length(to_url_hash) = 32),
  is_internal boolean not null,
  is_fragment boolean not null default false,
  rel text[] not null default '{}' check (cardinality(rel) <= 10 and array_to_string(rel, ' ') ~ '^[a-z0-9 -]{0,200}$'),
  target_blank boolean not null default false,
  anchor_text text check (anchor_text is null or length(anchor_text) <= 200),
  in_landmark text not null default 'none' check (in_landmark in ('header', 'nav', 'main', 'aside', 'footer', 'none')),
  occurrences integer not null default 1 check (occurrences >= 1),
  foreign key (run_id, project_id, organization_id)
    references public.analysis_runs (id, project_id, organization_id) on delete cascade,
  foreign key (page_id, run_id) references public.analysis_pages (id, run_id) on delete cascade,
  unique (page_id, to_url_hash)
);
create index analysis_page_links_target_idx on public.analysis_page_links (run_id, to_url_hash);

-- Status of link targets that were not crawled (own fetcher, verified host only).
create table public.analysis_url_checks (
  id bigint generated always as identity primary key,
  run_id uuid not null,
  project_id uuid not null,
  organization_id uuid not null,
  url text not null check (url ~ '^https?://' and length(url) <= 2048),
  url_hash bytea not null check (length(url_hash) = 32),
  http_status integer check (http_status is null or http_status between 100 and 599),
  final_url text check (final_url is null or (final_url ~ '^https?://' and length(final_url) <= 2048)),
  method text not null check (method in ('crawl', 'head', 'get')),
  attempts smallint not null default 1 check (attempts between 1 and 3),
  error_code text check (error_code is null or error_code ~ '^[A-Z0-9_]{1,64}$'),
  checked_at timestamptz not null default now(),
  foreign key (run_id, project_id, organization_id)
    references public.analysis_runs (id, project_id, organization_id) on delete cascade,
  unique (run_id, url_hash)
);

create table public.analysis_structured_data (
  page_id uuid not null,
  observed_in text not null check (observed_in in ('rendered', 'source')),
  position smallint not null check (position between 0 and 49),
  run_id uuid not null,
  project_id uuid not null,
  organization_id uuid not null,
  format text not null check (format in ('json-ld', 'microdata', 'rdfa')),
  types text[] not null default '{}' check (cardinality(types) <= 20),
  parse_ok boolean not null,
  error text check (error is null or length(error) <= 300),
  item_count integer not null default 0 check (item_count >= 0),
  property_keys text[] not null default '{}' check (cardinality(property_keys) <= 100),
  primary key (page_id, observed_in, position),
  foreign key (run_id, project_id, organization_id)
    references public.analysis_runs (id, project_id, organization_id) on delete cascade,
  foreign key (page_id, run_id) references public.analysis_pages (id, run_id) on delete cascade
);

create table public.analysis_page_headings (
  page_id uuid not null,
  position smallint not null check (position between 0 and 199),
  run_id uuid not null,
  project_id uuid not null,
  organization_id uuid not null,
  level smallint not null check (level between 1 and 6),
  text text not null check (length(text) <= 300),
  in_landmark text not null default 'none' check (in_landmark in ('header', 'nav', 'main', 'aside', 'footer', 'none')),
  is_question boolean not null default false,
  primary key (page_id, position),
  foreign key (run_id, project_id, organization_id)
    references public.analysis_runs (id, project_id, organization_id) on delete cascade,
  foreign key (page_id, run_id) references public.analysis_pages (id, run_id) on delete cascade
);

create table public.analysis_page_images (
  page_id uuid not null,
  position smallint not null check (position between 0 and 199),
  run_id uuid not null,
  project_id uuid not null,
  organization_id uuid not null,
  src text check (src is null or (src ~ '^https?://' and length(src) <= 2048)),
  src_kind text not null check (src_kind in ('url', 'data', 'missing')),
  -- NULL: the alt attribute is absent. Empty string: declared decorative.
  alt text check (alt is null or length(alt) <= 500),
  width integer check (width is null or width >= 0),
  height integer check (height is null or height >= 0),
  loading text check (loading is null or loading in ('lazy', 'eager', 'auto')),
  in_landmark text not null default 'none' check (in_landmark in ('header', 'nav', 'main', 'aside', 'footer', 'none')),
  is_external boolean not null default false,
  constraint analysis_page_images_src check ((src_kind = 'url') = (src is not null)),
  primary key (page_id, position),
  foreign key (run_id, project_id, organization_id)
    references public.analysis_runs (id, project_id, organization_id) on delete cascade,
  foreign key (page_id, run_id) references public.analysis_pages (id, run_id) on delete cascade
);

create table public.analysis_page_questions (
  page_id uuid not null,
  position smallint not null check (position between 0 and 99),
  run_id uuid not null,
  project_id uuid not null,
  organization_id uuid not null,
  source_kind text not null check (source_kind in ('heading', 'summary', 'button', 'dt', 'json_ld', 'text')),
  question text not null check (length(question) between 1 and 300),
  -- Whether an answer element exists in the HTML. Answer text is never stored, only its length.
  answer_present boolean not null,
  answer_words integer check (answer_words is null or answer_words >= 0),
  in_faq_section boolean not null default false,
  primary key (page_id, position),
  foreign key (run_id, project_id, organization_id)
    references public.analysis_runs (id, project_id, organization_id) on delete cascade,
  foreign key (page_id, run_id) references public.analysis_pages (id, run_id) on delete cascade
);

create table public.analysis_entity_observations (
  page_id uuid not null,
  position smallint not null check (position between 0 and 49),
  run_id uuid not null,
  project_id uuid not null,
  organization_id uuid not null,
  kind text not null check (kind in (
    'site_name', 'organization_name', 'brand_name', 'logo', 'same_as', 'contact_email_domain',
    'telephone_present', 'address_present', 'author', 'date_published', 'date_modified'
  )),
  value text not null check (length(value) between 1 and 300),
  source text not null check (source in ('og', 'json-ld', 'microdata', 'meta', 'title_suffix', 'footer_copyright')),
  observed_in text not null check (observed_in in ('rendered', 'source')),
  primary key (page_id, position),
  foreign key (run_id, project_id, organization_id)
    references public.analysis_runs (id, project_id, organization_id) on delete cascade,
  foreign key (page_id, run_id) references public.analysis_pages (id, run_id) on delete cascade
);
create index analysis_entity_observations_run_kind_idx on public.analysis_entity_observations (run_id, kind);

create table public.analysis_finding_pages (
  finding_id uuid not null,
  page_id uuid not null,
  run_id uuid not null,
  project_id uuid not null,
  organization_id uuid not null,
  primary key (finding_id, page_id),
  foreign key (run_id, project_id, organization_id)
    references public.analysis_runs (id, project_id, organization_id) on delete cascade,
  foreign key (finding_id, run_id) references public.analysis_findings (id, run_id) on delete cascade,
  foreign key (page_id, run_id) references public.analysis_pages (id, run_id) on delete cascade
);
create index analysis_finding_pages_page_idx on public.analysis_finding_pages (page_id);

create table public.analysis_run_summaries (
  run_id uuid primary key,
  project_id uuid not null,
  organization_id uuid not null,
  pages_fetched integer not null default 0 check (pages_fetched >= 0),
  pages_failed integer not null default 0 check (pages_failed >= 0),
  pages_skipped integer not null default 0 check (pages_skipped >= 0),
  findings_total integer not null default 0 check (findings_total >= 0),
  pages_with_findings integer not null default 0 check (pages_with_findings >= 0),
  broken_links integer not null default 0 check (broken_links >= 0),
  duplicate_groups integer not null default 0 check (duplicate_groups >= 0),
  findings_by_severity jsonb not null default '{}' check (jsonb_typeof(findings_by_severity) = 'object'),
  findings_by_category jsonb not null default '{}' check (jsonb_typeof(findings_by_category) = 'object'),
  pages_by_status_class jsonb not null default '{}' check (jsonb_typeof(pages_by_status_class) = 'object'),
  pages_by_indexability jsonb not null default '{}' check (jsonb_typeof(pages_by_indexability) = 'object'),
  created_at timestamptz not null default now(),
  foreign key (run_id, project_id, organization_id)
    references public.analysis_runs (id, project_id, organization_id) on delete cascade
);

-- ---------------------------------------------------------------------------
-- Row Level Security and grants
-- ---------------------------------------------------------------------------

do $$
declare
  table_name text;
begin
  foreach table_name in array array[
    'analysis_crawl_configs', 'crawl_budget_reservations', 'analysis_crawl_urls', 'analysis_page_links',
    'analysis_url_checks', 'analysis_structured_data', 'analysis_page_headings', 'analysis_page_images',
    'analysis_page_questions', 'analysis_entity_observations', 'analysis_finding_pages', 'analysis_run_summaries'
  ] loop
    execute format('alter table public.%I enable row level security', table_name);
    execute format('alter table public.%I force row level security', table_name);
    execute format($policy$
      create policy "organization members can read %1$s" on public.%1$I for select to authenticated
      using (exists (
        select 1 from public.organization_members as member
        where member.organization_id = %1$I.organization_id
          and member.user_id = (select auth.jwt() ->> 'sub')
      ))$policy$, table_name);
    execute format('revoke all on public.%I from public, anon, authenticated', table_name);
    execute format('grant select on public.%I to authenticated', table_name);
    execute format('grant select, insert, update, delete on public.%I to service_role', table_name);
  end loop;
end;
$$;

grant usage on sequence public.analysis_crawl_urls_seq_seq, public.analysis_page_links_id_seq,
  public.analysis_url_checks_id_seq to service_role;
