-- M9 (part 1): Competitor Intelligence tables, privileges and the extended task, AI and keyword sources.
--
-- * competitors: the businesses a team confirmed as competitors (at most five per project). A row is a public domain to
--   read; it never grants ownership, verification or any write permission.
-- * competitor_runs: one analysis of the project's own site and its competitors; one active run per project.
-- * competitor_snapshots: what the crawler read (competitor_id null = the project's own verified site). The original
--   document keeps original URLs and is service_role only; members read the masked copy.
-- * competitor_reports: the current comparison, one per project, stored with a generation (seo_monitoring_begin), so an
--   older computation that finishes last changes nothing.
-- * competitor_opportunities: deterministic opportunities under stable keys with the team's decision.
-- * competitor_changes: observed website changes (the in-app alerts of this feature). Search Console alerts stay in
--   seo_performance_events, whose windows and metrics do not apply to a competitor's page.

create table public.competitors (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null,
  organization_id uuid not null,
  domain text not null check (domain ~ '^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?$' and strpos(domain, '.') > 0 and domain !~ '^www\.'),
  host text not null check (host = domain or host = 'www.' || domain),
  name text check (name is null or length(btrim(name)) between 1 and 120),
  source text not null check (source in ('business_context', 'manual')),
  relevance text not null default 'unknown' check (relevance in ('high', 'medium', 'low', 'unknown')),
  note text check (note is null or length(note) between 1 and 500),
  created_by text not null check (length(btrim(created_by)) between 1 and 200),
  updated_by text not null check (length(btrim(updated_by)) between 1 and 200),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (project_id, organization_id) references public.projects (id, organization_id) on delete cascade,
  unique (project_id, domain),
  unique (id, project_id)
);

create table public.competitor_runs (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null,
  organization_id uuid not null,
  trigger text not null check (trigger in ('manual', 'scheduled')),
  refresh boolean not null default false,
  status text not null default 'queued' check (status in ('queued', 'running', 'succeeded', 'partial', 'failed')),
  sites_total integer not null default 0 check (sites_total between 0 and 6),
  sites_read integer not null default 0 check (sites_read between 0 and 6),
  sites_reused integer not null default 0 check (sites_reused between 0 and 6),
  sites_failed integer not null default 0 check (sites_failed between 0 and 6),
  error_code text check (error_code is null or error_code ~ '^[A-Z_]{1,60}$'),
  requested_by text check (requested_by is null or length(btrim(requested_by)) between 1 and 200),
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz,
  foreign key (project_id, organization_id) references public.projects (id, organization_id) on delete cascade,
  unique (id, project_id),
  constraint competitor_runs_finished check ((status in ('succeeded', 'partial', 'failed')) = (finished_at is not null))
);
create unique index competitor_runs_one_active on public.competitor_runs (project_id) where status in ('queued', 'running');
create index competitor_runs_project_idx on public.competitor_runs (project_id, created_at desc);
create index competitor_runs_organization_idx on public.competitor_runs (organization_id, created_at desc);

create table public.competitor_snapshots (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null,
  organization_id uuid not null,
  competitor_id uuid,
  run_id uuid not null,
  domain text not null check (length(domain) between 3 and 253),
  crawler_version text not null check (crawler_version ~ '^competitor-v[0-9]{1,3}$'),
  stop_reason text not null check (stop_reason ~ '^[a-z_]{1,40}$'),
  -- At least one page was read: only these are compared.
  usable boolean not null,
  pages_read integer not null check (pages_read between 0 and 11),
  snapshot jsonb not null check (jsonb_typeof(snapshot) = 'object' and octet_length(snapshot::text) <= 600000),
  snapshot_display jsonb generated always as (audit_internal.mask_jsonb(snapshot, 0)) stored,
  -- What the comparison with the previous readable snapshot covered (counts; no text).
  comparison jsonb not null default '{}' check (jsonb_typeof(comparison) = 'object'),
  crawled_at timestamptz not null,
  created_at timestamptz not null default now(),
  foreign key (project_id, organization_id) references public.projects (id, organization_id) on delete cascade,
  foreign key (competitor_id, project_id) references public.competitors (id, project_id) on delete cascade,
  foreign key (run_id, project_id) references public.competitor_runs (id, project_id) on delete cascade,
  unique nulls not distinct (run_id, competitor_id)
);
create index competitor_snapshots_latest_idx on public.competitor_snapshots (project_id, competitor_id, crawled_at desc);

create table public.competitor_reports (
  project_id uuid primary key,
  organization_id uuid not null,
  run_id uuid,
  engine_version text not null check (engine_version ~ '^compete-v[0-9]{1,3}$'),
  generation bigint not null check (generation > 0),
  result jsonb not null check (jsonb_typeof(result) = 'object' and octet_length(result::text) <= 2000000),
  result_display jsonb generated always as (audit_internal.mask_jsonb(result, 0)) stored,
  generated_at timestamptz not null default now(),
  foreign key (project_id, organization_id) references public.projects (id, organization_id) on delete cascade
);

create table public.competitor_opportunities (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null,
  organization_id uuid not null,
  item_key text not null check (item_key ~ '^[a-z0-9_:.-]{1,120}$'),
  engine_version text not null check (engine_version ~ '^compete-v[0-9]{1,3}$'),
  position integer not null check (position between 0 and 100),
  -- False: the latest analysis no longer finds it; kept because the team decided on it.
  detected boolean not null default true,
  item jsonb not null check (jsonb_typeof(item) = 'object' and octet_length(item::text) <= 40000),
  item_display jsonb generated always as (audit_internal.mask_jsonb(item, 0)) stored,
  status text not null default 'open' check (status in ('open', 'dismissed', 'task_created')),
  action_override text check (action_override is null or length(action_override) between 1 and 2000),
  note text check (note is null or length(note) between 1 and 500),
  task_id uuid,
  decided_by text check (decided_by is null or length(btrim(decided_by)) between 1 and 200),
  decided_at timestamptz,
  first_detected_at timestamptz not null default now(),
  last_detected_at timestamptz not null default now(),
  foreign key (project_id, organization_id) references public.projects (id, organization_id) on delete cascade,
  unique (project_id, item_key),
  constraint competitor_opportunities_task check ((status = 'task_created') = (task_id is not null))
);

create table public.competitor_changes (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null,
  organization_id uuid not null,
  competitor_id uuid not null,
  run_id uuid not null,
  fingerprint text not null check (fingerprint ~ '^[0-9a-f]{16}$'),
  kind text not null check (kind in ('title', 'description', 'heading', 'positioning', 'sections', 'structured_data', 'structure', 'new_page',
    'new_service_topic', 'sitemap_added', 'sitemap_removed', 'page_unavailable')),
  change jsonb not null check (jsonb_typeof(change) = 'object' and octet_length(change::text) <= 12000),
  change_display jsonb generated always as (audit_internal.mask_jsonb(change, 0)) stored,
  -- The change happened some time between these two readings; the exact moment is not known.
  observed_from timestamptz not null,
  observed_to timestamptz not null,
  status text not null default 'new' check (status in ('new', 'reviewed')),
  reviewed_by text check (reviewed_by is null or length(btrim(reviewed_by)) between 1 and 200),
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  foreign key (project_id, organization_id) references public.projects (id, organization_id) on delete cascade,
  foreign key (competitor_id, project_id) references public.competitors (id, project_id) on delete cascade,
  foreign key (run_id, project_id) references public.competitor_runs (id, project_id) on delete cascade,
  unique (run_id, competitor_id, fingerprint),
  constraint competitor_changes_window check (observed_from <= observed_to),
  constraint competitor_changes_review check ((status = 'reviewed') = (reviewed_at is not null))
);
create index competitor_changes_project_idx on public.competitor_changes (project_id, observed_to desc);

-- Scheduled refreshes are off until an editor turns them on.
create table public.competitor_settings (
  project_id uuid primary key,
  organization_id uuid not null,
  frequency text not null default 'off' check (frequency in ('off', 'weekly', 'monthly')),
  updated_by text not null check (length(btrim(updated_by)) between 1 and 200),
  updated_at timestamptz not null default now(),
  foreign key (project_id, organization_id) references public.projects (id, organization_id) on delete cascade
);

-- ---------------------------------------------------------------------------
-- Row Level Security and privileges
-- ---------------------------------------------------------------------------

do $$
declare
  name text;
begin
  foreach name in array array['competitors', 'competitor_runs', 'competitor_snapshots', 'competitor_reports', 'competitor_opportunities',
    'competitor_changes', 'competitor_settings'] loop
    execute format('alter table public.%I enable row level security', name);
    execute format('alter table public.%I force row level security', name);
    execute format('create policy "members read %s" on public.%I for select to authenticated using (seo_internal.is_member(organization_id))',
      replace(name, '_', ' '), name);
    execute format('revoke all on table public.%I from public, anon, authenticated', name);
  end loop;
end;
$$;

-- Not: created_by, updated_by.
grant select (id, project_id, organization_id, domain, host, name, source, relevance, note, created_at, updated_at) on public.competitors to authenticated;
-- Not: requested_by.
grant select (id, project_id, organization_id, trigger, refresh, status, sites_total, sites_read, sites_reused, sites_failed, error_code, created_at,
  started_at, finished_at) on public.competitor_runs to authenticated;
-- Not: snapshot (original URLs).
grant select (id, project_id, organization_id, competitor_id, run_id, domain, crawler_version, stop_reason, usable, pages_read, snapshot_display,
  comparison, crawled_at, created_at) on public.competitor_snapshots to authenticated;
-- Not: generation, result.
grant select (project_id, organization_id, run_id, engine_version, result_display, generated_at) on public.competitor_reports to authenticated;
-- Not: item, decided_by.
grant select (id, project_id, organization_id, item_key, engine_version, position, detected, item_display, status, action_override, note, task_id,
  decided_at, first_detected_at, last_detected_at) on public.competitor_opportunities to authenticated;
-- Not: change, fingerprint, reviewed_by.
grant select (id, project_id, organization_id, competitor_id, run_id, kind, change_display, observed_from, observed_to, status, reviewed_at, created_at)
  on public.competitor_changes to authenticated;
-- Not: updated_by.
grant select (project_id, organization_id, frequency, updated_at) on public.competitor_settings to authenticated;

-- ---------------------------------------------------------------------------
-- Extended sources: Action Plan tasks, AI generations, saved keywords
-- ---------------------------------------------------------------------------

alter table public.seo_tasks drop constraint seo_tasks_source_check;
alter table public.seo_tasks add constraint seo_tasks_source_check
  check (source in ('ai_plan', 'recommendation', 'suggestion', 'manual', 'audit_finding', 'performance_event', 'algorithm_update', 'competitor'));
drop index public.seo_tasks_open_source;
create unique index seo_tasks_open_source on public.seo_tasks (project_id, source, source_ref)
  where source_ref is not null and source in ('recommendation', 'suggestion', 'ai_plan', 'audit_finding', 'performance_event', 'algorithm_update', 'competitor')
    and status not in ('rejected');

alter table public.ai_generations drop constraint ai_generations_kind_check;
alter table public.ai_generations add constraint ai_generations_kind_check
  check (kind in ('summary', 'copilot', 'optimize', 'strategy', 'plan', 'event', 'recovery', 'competitive'));

alter table public.seo_saved_keywords drop constraint seo_saved_keywords_source_check;
alter table public.seo_saved_keywords add constraint seo_saved_keywords_source_check
  check (source in ('search_console', 'content', 'manual', 'competitor'));

-- Body as 20261223090000, with competitor among the deduplicated sources.
create or replace function public.seo_task_create(p_project_id uuid, p_task jsonb, p_actor text)
returns jsonb
language plpgsql
set search_path = ''
as $$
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
    and source in ('recommendation', 'suggestion', 'ai_plan', 'audit_finding', 'performance_event', 'algorithm_update', 'competitor') and status <> 'rejected';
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
$$;
