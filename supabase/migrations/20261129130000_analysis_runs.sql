-- M2: persistent analysis runs, a transactional dispatch outbox, page snapshots,
-- deterministic findings, provider usage and organization limits.
--
-- Security model
-- * Organization members can read rows of their organization (RLS on organization_id).
-- * Browser roles cannot write. Every write goes through the functions below, which
--   only the service role (Edge Functions) can execute.
-- * Composite foreign keys tie every row to the same (project, organization) pair as
--   its parent, so a run, page, finding or usage row can never point across tenants.

alter table public.projects
  add constraint projects_id_organization_key unique (id, organization_id);

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table public.analysis_runs (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null,
  organization_id uuid not null,
  scope text not null default 'homepage' check (scope in ('homepage', 'site')),
  page_limit integer not null default 1 check (page_limit between 1 and 500),
  status text not null default 'queued'
    check (status in ('queued', 'running', 'succeeded', 'failed')),
  stage text not null default 'queued'
    check (stage in ('queued', 'fetching', 'analysing', 'saving', 'completed', 'failed')),
  pages_done integer not null default 0 check (pages_done >= 0),
  findings_count integer not null default 0 check (findings_count >= 0),
  requested_by text not null check (length(btrim(requested_by)) > 0),
  error_code text check (error_code is null or error_code ~ '^[A-Z0-9_]{1,64}$'),
  error_message text check (error_message is null or length(error_message) <= 500),
  created_at timestamptz not null default now(),
  started_at timestamptz,
  heartbeat_at timestamptz,
  finished_at timestamptz,
  foreign key (project_id, organization_id)
    references public.projects (id, organization_id) on delete cascade,
  unique (id, project_id, organization_id),
  constraint analysis_runs_homepage_single_page check (scope <> 'homepage' or page_limit = 1),
  constraint analysis_runs_status_stage check (
    (status = 'queued' and stage = 'queued')
    or (status = 'running' and stage in ('fetching', 'analysing', 'saving'))
    or (status = 'succeeded' and stage = 'completed')
    or (status = 'failed' and stage = 'failed')
  ),
  constraint analysis_runs_finished check (
    (status in ('succeeded', 'failed')) = (finished_at is not null)
  ),
  constraint analysis_runs_failure_reason check (
    status <> 'failed' or error_code is not null
  )
);

-- One active run per project; this is what makes "start analysis" idempotent.
create unique index analysis_runs_one_active_per_project
  on public.analysis_runs (project_id)
  where status in ('queued', 'running');
create index analysis_runs_project_created_idx
  on public.analysis_runs (project_id, created_at desc);
create index analysis_runs_organization_created_idx
  on public.analysis_runs (organization_id, created_at desc);

create table public.analysis_dispatch_outbox (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null unique references public.analysis_runs (id) on delete cascade,
  event_name text not null check (event_name = 'analysis/run.requested'),
  -- Stable Inngest event ID: Inngest ignores repeats of the same ID for 24 hours.
  event_id text not null unique,
  status text not null default 'pending' check (status in ('pending', 'sent', 'failed', 'abandoned')),
  attempts integer not null default 0 check (attempts >= 0),
  next_attempt_at timestamptz not null default now(),
  last_error text check (last_error is null or length(last_error) <= 500),
  created_at timestamptz not null default now(),
  sent_at timestamptz
);

create index analysis_dispatch_outbox_due_idx
  on public.analysis_dispatch_outbox (next_attempt_at)
  where status = 'pending';

create table public.analysis_pages (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null,
  project_id uuid not null,
  organization_id uuid not null,
  url text not null check (url ~ '^https?://' and length(url) <= 2048),
  final_url text check (final_url is null or (final_url ~ '^https?://' and length(final_url) <= 2048)),
  http_status integer check (http_status is null or http_status between 100 and 599),
  title text check (title is null or length(title) <= 1000),
  meta_description text check (meta_description is null or length(meta_description) <= 2000),
  headings jsonb not null default '[]'::jsonb check (jsonb_typeof(headings) = 'array'),
  internal_link_count integer not null default 0 check (internal_link_count >= 0),
  external_link_count integer not null default 0 check (external_link_count >= 0),
  word_count integer not null default 0 check (word_count >= 0),
  fetched_at timestamptz not null default now(),
  foreign key (run_id, project_id, organization_id)
    references public.analysis_runs (id, project_id, organization_id) on delete cascade,
  unique (run_id, url),
  unique (id, run_id)
);

create index analysis_pages_project_idx on public.analysis_pages (project_id, fetched_at desc);

create table public.analysis_findings (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null,
  page_id uuid not null,
  project_id uuid not null,
  organization_id uuid not null,
  rule_id text not null check (rule_id ~ '^[a-z0-9_.-]{1,80}$'),
  rule_version integer not null check (rule_version > 0),
  category text not null check (category in ('availability', 'metadata', 'headings', 'links', 'content')),
  severity text not null check (severity in ('critical', 'high', 'medium', 'low')),
  title text not null check (length(title) between 1 and 200),
  description text not null check (length(description) between 1 and 1000),
  recommendation text not null check (length(recommendation) between 1 and 1000),
  evidence jsonb not null default '{}'::jsonb check (jsonb_typeof(evidence) = 'object'),
  created_at timestamptz not null default now(),
  foreign key (page_id, run_id) references public.analysis_pages (id, run_id) on delete cascade,
  foreign key (run_id, project_id, organization_id)
    references public.analysis_runs (id, project_id, organization_id) on delete cascade,
  unique (run_id, page_id, rule_id)
);

create index analysis_findings_project_idx on public.analysis_findings (project_id, created_at desc);

create table public.provider_usage (
  id bigint generated always as identity primary key,
  organization_id uuid not null,
  project_id uuid not null,
  run_id uuid,
  provider text not null check (provider in ('firecrawl')),
  operation text not null check (operation in ('scrape')),
  request_count integer not null check (request_count > 0),
  -- Only what the provider reported. NULL means the provider did not report a figure.
  credits_used numeric check (credits_used is null or credits_used >= 0),
  outcome text not null check (outcome in ('succeeded', 'failed')),
  idempotency_key text not null unique check (length(idempotency_key) <= 300),
  created_at timestamptz not null default now(),
  foreign key (project_id, organization_id)
    references public.projects (id, organization_id) on delete cascade,
  foreign key (run_id, project_id, organization_id)
    references public.analysis_runs (id, project_id, organization_id) on delete cascade
);

create index provider_usage_organization_created_idx
  on public.provider_usage (organization_id, provider, created_at desc);

-- Per-organization overrides. Without a row the defaults in
-- app_private.analysis_limits() apply.
create table public.organization_usage_limits (
  organization_id uuid primary key references public.organizations (id) on delete cascade,
  max_analysis_runs_per_day integer check (max_analysis_runs_per_day is null or max_analysis_runs_per_day >= 0),
  max_firecrawl_requests_per_30_days integer
    check (max_firecrawl_requests_per_30_days is null or max_firecrawl_requests_per_30_days >= 0),
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Row Level Security: members read their organization's rows; nobody else.
-- ---------------------------------------------------------------------------

alter table public.analysis_runs enable row level security;
alter table public.analysis_runs force row level security;
alter table public.analysis_dispatch_outbox enable row level security;
alter table public.analysis_dispatch_outbox force row level security;
alter table public.analysis_pages enable row level security;
alter table public.analysis_pages force row level security;
alter table public.analysis_findings enable row level security;
alter table public.analysis_findings force row level security;
alter table public.provider_usage enable row level security;
alter table public.provider_usage force row level security;
alter table public.organization_usage_limits enable row level security;
alter table public.organization_usage_limits force row level security;

create policy "organization members can read analysis runs"
  on public.analysis_runs for select to authenticated
  using (exists (
    select 1 from public.organization_members as member
    where member.organization_id = analysis_runs.organization_id
      and member.user_id = (select auth.jwt() ->> 'sub')
  ));

create policy "organization members can read analysis pages"
  on public.analysis_pages for select to authenticated
  using (exists (
    select 1 from public.organization_members as member
    where member.organization_id = analysis_pages.organization_id
      and member.user_id = (select auth.jwt() ->> 'sub')
  ));

create policy "organization members can read analysis findings"
  on public.analysis_findings for select to authenticated
  using (exists (
    select 1 from public.organization_members as member
    where member.organization_id = analysis_findings.organization_id
      and member.user_id = (select auth.jwt() ->> 'sub')
  ));

create policy "organization members can read provider usage"
  on public.provider_usage for select to authenticated
  using (exists (
    select 1 from public.organization_members as member
    where member.organization_id = provider_usage.organization_id
      and member.user_id = (select auth.jwt() ->> 'sub')
  ));

create policy "organization members can read usage limits"
  on public.organization_usage_limits for select to authenticated
  using (exists (
    select 1 from public.organization_members as member
    where member.organization_id = organization_usage_limits.organization_id
      and member.user_id = (select auth.jwt() ->> 'sub')
  ));

-- The outbox has no policies: browser roles can never see it.

revoke all on public.analysis_runs, public.analysis_dispatch_outbox, public.analysis_pages,
  public.analysis_findings, public.provider_usage, public.organization_usage_limits
  from public, anon, authenticated;

grant select on public.analysis_runs, public.analysis_pages, public.analysis_findings,
  public.provider_usage, public.organization_usage_limits to authenticated;

grant select, insert, update, delete on public.analysis_runs, public.analysis_dispatch_outbox,
  public.analysis_pages, public.analysis_findings, public.provider_usage,
  public.organization_usage_limits to service_role;
grant usage on sequence public.provider_usage_id_seq to service_role;

-- ---------------------------------------------------------------------------
-- Configuration and state machine (defined once, here)
-- ---------------------------------------------------------------------------

create or replace function app_private.analysis_limits(p_organization_id uuid)
returns table (max_runs_per_day integer, max_firecrawl_requests_per_30_days integer)
language sql
stable
set search_path = ''
as $$
  select
    coalesce((select l.max_analysis_runs_per_day from public.organization_usage_limits as l
              where l.organization_id = p_organization_id), 20),
    coalesce((select l.max_firecrawl_requests_per_30_days from public.organization_usage_limits as l
              where l.organization_id = p_organization_id), 300);
$$;

create or replace function app_private.analysis_transition_allowed(
  p_from_status text, p_from_stage text, p_to_status text, p_to_stage text
)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select (p_from_status, p_from_stage) = (p_to_status, p_to_stage)
    or (p_from_status, p_from_stage, p_to_status, p_to_stage) in (
      ('queued', 'queued', 'running', 'fetching'),
      ('running', 'fetching', 'running', 'analysing'),
      ('running', 'analysing', 'running', 'saving'),
      ('running', 'saving', 'succeeded', 'completed')
    )
    or (p_from_status in ('queued', 'running') and (p_to_status, p_to_stage) = ('failed', 'failed'));
$$;

revoke all on function app_private.analysis_limits(uuid) from public, anon, authenticated;
revoke all on function app_private.analysis_transition_allowed(text, text, text, text)
  from public, anon, authenticated;
grant execute on function app_private.analysis_limits(uuid) to service_role;
grant execute on function app_private.analysis_transition_allowed(text, text, text, text) to service_role;

-- ---------------------------------------------------------------------------
-- Backend operations (service role only)
-- ---------------------------------------------------------------------------

-- Fails runs that can no longer finish so they never block a project forever.
create or replace function public.fail_stale_analysis_runs(p_project_id uuid default null)
returns integer
language plpgsql
set search_path = ''
as $$
declare
  failed_count integer;
begin
  with stale as (
    select run.id,
      case
        when run.status = 'running' then 'STALE_RUN'
        when outbox.status = 'sent' then 'WORKER_NOT_STARTED'
        else 'DISPATCH_FAILED'
      end as code
    from public.analysis_runs as run
    left join public.analysis_dispatch_outbox as outbox on outbox.run_id = run.id
    where (p_project_id is null or run.project_id = p_project_id)
      and (
        (run.status = 'running' and coalesce(run.heartbeat_at, run.started_at) < now() - interval '20 minutes')
        or (run.status = 'queued' and run.created_at < now() - interval '45 minutes')
      )
    for update of run skip locked
  ), updated as (
    update public.analysis_runs as run
    set status = 'failed',
        stage = 'failed',
        error_code = stale.code,
        error_message = case stale.code
          when 'STALE_RUN' then 'The analysis stopped responding and was ended.'
          when 'WORKER_NOT_STARTED' then 'The analysis was queued but background processing never started it.'
          else 'The analysis could not be handed to background processing.'
        end,
        finished_at = now()
    from stale
    where run.id = stale.id
    returning run.id
  )
  select count(*) into failed_count from updated;

  update public.analysis_dispatch_outbox as outbox
  set status = 'abandoned'
  from public.analysis_runs as run
  where outbox.run_id = run.id and run.status = 'failed' and outbox.status = 'pending';

  return failed_count;
end;
$$;

-- Creates a run and its dispatch outbox row in one transaction, or returns the
-- project's active run. Re-checks authorization and limits on the server.
create or replace function public.create_analysis_run(p_project_id uuid, p_actor_user_id text)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  project_row public.projects%rowtype;
  active_run public.analysis_runs%rowtype;
  new_run public.analysis_runs%rowtype;
  limits record;
  runs_today integer;
  requests_30_days integer;
begin
  if p_actor_user_id is null or length(btrim(p_actor_user_id)) = 0 then
    raise exception 'Authentication is required' using errcode = '28000';
  end if;

  -- Serializes concurrent starts for the same project.
  select * into project_row from public.projects where id = p_project_id for update;
  if project_row.id is null then
    raise exception 'Project not found' using errcode = 'P0002';
  end if;
  if not exists (
    select 1 from public.organization_members as member
    where member.organization_id = project_row.organization_id
      and member.user_id = p_actor_user_id
      and member.role in ('owner', 'admin', 'editor')
  ) then
    raise exception 'Not allowed to start analysis for this project' using errcode = '42501';
  end if;
  if project_row.archived then
    raise exception 'Project is archived' using errcode = 'AV003';
  end if;
  if project_row.verification_status <> 'verified' or project_row.verified_at is null then
    raise exception 'Website ownership is not verified' using errcode = 'AV001';
  end if;
  if not exists (select 1 from public.business_contexts where project_id = p_project_id) then
    raise exception 'Business context is required' using errcode = 'AV002';
  end if;

  perform public.fail_stale_analysis_runs(p_project_id);

  select * into active_run from public.analysis_runs
  where project_id = p_project_id and status in ('queued', 'running');
  if active_run.id is not null then
    return jsonb_build_object('run_id', active_run.id, 'created', false);
  end if;

  select * into limits from app_private.analysis_limits(project_row.organization_id);
  select count(*) into runs_today from public.analysis_runs
  where organization_id = project_row.organization_id and created_at > now() - interval '1 day';
  if runs_today >= limits.max_runs_per_day then
    raise exception 'Daily analysis limit reached (% runs per day)', limits.max_runs_per_day
      using errcode = 'AL001';
  end if;
  select coalesce(sum(request_count), 0) into requests_30_days from public.provider_usage
  where organization_id = project_row.organization_id and provider = 'firecrawl'
    and created_at > now() - interval '30 days';
  if requests_30_days >= limits.max_firecrawl_requests_per_30_days then
    raise exception 'Website fetch limit reached (% requests per 30 days)',
      limits.max_firecrawl_requests_per_30_days using errcode = 'AL002';
  end if;

  insert into public.analysis_runs (project_id, organization_id, requested_by)
  values (project_row.id, project_row.organization_id, p_actor_user_id)
  returning * into new_run;

  insert into public.analysis_dispatch_outbox (run_id, event_name, event_id)
  values (new_run.id, 'analysis/run.requested', 'analysis-run-' || new_run.id::text);

  return jsonb_build_object('run_id', new_run.id, 'created', true);
end;
$$;

-- Leases due outbox rows for dispatch. A lease lasts two minutes, so a crashed
-- dispatcher's rows become due again. Repeated sends are harmless: the event ID is stable.
create or replace function public.claim_analysis_dispatches(p_run_id uuid default null, p_limit integer default 20)
returns table (outbox_id uuid, run_id uuid, project_id uuid, event_name text, event_id text, attempts integer)
language sql
set search_path = ''
as $$
  with due as (
    select outbox.id
    from public.analysis_dispatch_outbox as outbox
    where outbox.status = 'pending'
      and (p_run_id is null or outbox.run_id = p_run_id)
      and (p_run_id is not null or outbox.next_attempt_at <= now())
    order by outbox.next_attempt_at
    limit greatest(1, least(p_limit, 100))
    for update skip locked
  )
  update public.analysis_dispatch_outbox as outbox
  set attempts = outbox.attempts + 1,
      next_attempt_at = now() + interval '2 minutes'
  from due, public.analysis_runs as run
  where outbox.id = due.id and run.id = outbox.run_id
  returning outbox.id, outbox.run_id, run.project_id, outbox.event_name, outbox.event_id, outbox.attempts;
$$;

create or replace function public.settle_analysis_dispatch(p_outbox_id uuid, p_sent boolean, p_error text default null)
returns void
language plpgsql
set search_path = ''
as $$
declare
  row_attempts integer;
  row_run_id uuid;
begin
  if p_sent then
    update public.analysis_dispatch_outbox
    set status = 'sent', sent_at = now(), last_error = null
    where id = p_outbox_id and status = 'pending';
    return;
  end if;

  update public.analysis_dispatch_outbox
  set last_error = left(coalesce(p_error, 'Dispatch failed'), 500),
      next_attempt_at = now() + least(interval '30 minutes', interval '30 seconds' * power(2, attempts))
  where id = p_outbox_id and status = 'pending'
  returning attempts, run_id into row_attempts, row_run_id;

  if row_attempts >= 8 then
    update public.analysis_dispatch_outbox set status = 'failed' where id = p_outbox_id;
    update public.analysis_runs
    set status = 'failed', stage = 'failed', error_code = 'DISPATCH_FAILED',
        error_message = 'The analysis could not be handed to background processing.',
        finished_at = now()
    where id = row_run_id and status = 'queued';
  end if;
end;
$$;

-- The only way a run changes state. Same-state calls are no-ops so retried steps are safe.
create or replace function public.transition_analysis_run(
  p_run_id uuid,
  p_status text,
  p_stage text,
  p_error_code text default null,
  p_error_message text default null
)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  run_row public.analysis_runs%rowtype;
begin
  select * into run_row from public.analysis_runs where id = p_run_id for update;
  if run_row.id is null then
    raise exception 'Analysis run not found' using errcode = 'P0002';
  end if;
  if run_row.status in ('succeeded', 'failed') and (run_row.status, run_row.stage) <> (p_status, p_stage) then
    raise exception 'Analysis run already finished as %', run_row.status using errcode = 'AT002';
  end if;
  if not app_private.analysis_transition_allowed(run_row.status, run_row.stage, p_status, p_stage) then
    raise exception 'Invalid analysis transition %/% -> %/%',
      run_row.status, run_row.stage, p_status, p_stage using errcode = 'AT001';
  end if;

  update public.analysis_runs
  set status = p_status,
      stage = p_stage,
      started_at = coalesce(started_at, case when p_status = 'running' then now() end),
      heartbeat_at = now(),
      finished_at = case when p_status in ('succeeded', 'failed') then coalesce(finished_at, now()) end,
      error_code = case when p_status = 'failed' then coalesce(p_error_code, error_code, 'ANALYSIS_FAILED') end,
      error_message = case when p_status = 'failed' then left(coalesce(p_error_message, error_message), 500) end,
      pages_done = case when p_status = 'succeeded'
        then (select count(*) from public.analysis_pages where run_id = p_run_id) else pages_done end,
      findings_count = case when p_status = 'succeeded'
        then (select count(*) from public.analysis_findings where run_id = p_run_id) else findings_count end
  where id = p_run_id
  returning * into run_row;

  return jsonb_build_object(
    'id', run_row.id, 'project_id', run_row.project_id, 'organization_id', run_row.organization_id,
    'status', run_row.status, 'stage', run_row.stage
  );
end;
$$;

-- Records one provider request. Idempotent on p_idempotency_key.
create or replace function public.record_provider_usage(
  p_run_id uuid,
  p_provider text,
  p_operation text,
  p_request_count integer,
  p_credits_used numeric,
  p_outcome text,
  p_idempotency_key text
)
returns void
language sql
set search_path = ''
as $$
  insert into public.provider_usage (
    organization_id, project_id, run_id, provider, operation, request_count,
    credits_used, outcome, idempotency_key
  )
  select run.organization_id, run.project_id, run.id, p_provider, p_operation, p_request_count,
    p_credits_used, p_outcome, p_idempotency_key
  from public.analysis_runs as run
  where run.id = p_run_id
  on conflict (idempotency_key) do nothing;
$$;

-- Saves a fetched page and the usage of the request that fetched it in one
-- transaction. Idempotent: a retry for the same (run, url) returns the existing page.
create or replace function public.save_analysis_page(
  p_run_id uuid,
  p_url text,
  p_snapshot jsonb,
  p_credits_used numeric,
  p_usage_key text
)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  run_row public.analysis_runs%rowtype;
  page_id uuid;
begin
  select * into run_row from public.analysis_runs where id = p_run_id;
  if run_row.id is null or run_row.status <> 'running' then
    raise exception 'Analysis run is not running' using errcode = 'AT002';
  end if;

  insert into public.analysis_pages (
    run_id, project_id, organization_id, url, final_url, http_status, title, meta_description,
    headings, internal_link_count, external_link_count, word_count
  )
  values (
    run_row.id, run_row.project_id, run_row.organization_id, p_url,
    p_snapshot ->> 'final_url',
    (p_snapshot ->> 'http_status')::integer,
    p_snapshot ->> 'title',
    p_snapshot ->> 'meta_description',
    coalesce(p_snapshot -> 'headings', '[]'::jsonb),
    coalesce((p_snapshot ->> 'internal_link_count')::integer, 0),
    coalesce((p_snapshot ->> 'external_link_count')::integer, 0),
    coalesce((p_snapshot ->> 'word_count')::integer, 0)
  )
  on conflict (run_id, url) do nothing
  returning id into page_id;

  if page_id is null then
    select id into page_id from public.analysis_pages where run_id = p_run_id and url = p_url;
  end if;

  perform public.record_provider_usage(
    p_run_id, 'firecrawl', 'scrape', 1, p_credits_used, 'succeeded', p_usage_key
  );
  update public.analysis_runs set heartbeat_at = now() where id = p_run_id;
  return page_id;
end;
$$;

-- Replaces the findings of one page in one run. Retries produce the same rows.
create or replace function public.replace_analysis_findings(p_run_id uuid, p_page_id uuid, p_findings jsonb)
returns integer
language plpgsql
set search_path = ''
as $$
declare
  run_row public.analysis_runs%rowtype;
  inserted integer;
begin
  if jsonb_typeof(p_findings) <> 'array' then
    raise exception 'Findings must be an array' using errcode = '22023';
  end if;
  select * into run_row from public.analysis_runs where id = p_run_id;
  if run_row.id is null or run_row.status <> 'running' then
    raise exception 'Analysis run is not running' using errcode = 'AT002';
  end if;

  delete from public.analysis_findings where run_id = p_run_id and page_id = p_page_id;
  insert into public.analysis_findings (
    run_id, page_id, project_id, organization_id, rule_id, rule_version, category, severity,
    title, description, recommendation, evidence
  )
  select p_run_id, p_page_id, run_row.project_id, run_row.organization_id,
    finding.rule_id, finding.rule_version, finding.category, finding.severity,
    finding.title, finding.description, finding.recommendation, coalesce(finding.evidence, '{}'::jsonb)
  from jsonb_to_recordset(p_findings) as finding(
    rule_id text, rule_version integer, category text, severity text,
    title text, description text, recommendation text, evidence jsonb
  );
  get diagnostics inserted = row_count;
  update public.analysis_runs set heartbeat_at = now() where id = p_run_id;
  return inserted;
end;
$$;

revoke all on function public.fail_stale_analysis_runs(uuid) from public, anon, authenticated;
revoke all on function public.create_analysis_run(uuid, text) from public, anon, authenticated;
revoke all on function public.claim_analysis_dispatches(uuid, integer) from public, anon, authenticated;
revoke all on function public.settle_analysis_dispatch(uuid, boolean, text) from public, anon, authenticated;
revoke all on function public.transition_analysis_run(uuid, text, text, text, text) from public, anon, authenticated;
revoke all on function public.record_provider_usage(uuid, text, text, integer, numeric, text, text)
  from public, anon, authenticated;
revoke all on function public.save_analysis_page(uuid, text, jsonb, numeric, text) from public, anon, authenticated;
revoke all on function public.replace_analysis_findings(uuid, uuid, jsonb) from public, anon, authenticated;

grant execute on function public.fail_stale_analysis_runs(uuid) to service_role;
grant execute on function public.create_analysis_run(uuid, text) to service_role;
grant execute on function public.claim_analysis_dispatches(uuid, integer) to service_role;
grant execute on function public.settle_analysis_dispatch(uuid, boolean, text) to service_role;
grant execute on function public.transition_analysis_run(uuid, text, text, text, text) to service_role;
grant execute on function public.record_provider_usage(uuid, text, text, integer, numeric, text, text) to service_role;
grant execute on function public.save_analysis_page(uuid, text, jsonb, numeric, text) to service_role;
grant execute on function public.replace_analysis_findings(uuid, uuid, jsonb) to service_role;
