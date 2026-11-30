-- M4.3: what the crawl coordinator needs from the database. Additive.
-- * Seed canonicalization identical to the crawler's URL normalizer (percent-encoding).
-- * A hard 300-page ceiling per site run.
-- * Idempotent claims (lease key), stop reasons, discovery outcome, stored robots policies.
-- * Provider usage recorded before each request (pending) and settled after, so a crash between
--   the request and its record leaves an "unknown" row instead of nothing.
-- * Run cancellation, a run time limit, and cleanup of leases and pending usage when a run ends.
-- * A run summary written from stored rows.

-- ---------------------------------------------------------------------------
-- Seed canonicalization
-- ---------------------------------------------------------------------------

-- RFC 3986 6.2.2: uppercase percent-escapes and decode the ones for unreserved characters.
-- Same rule as normalizePercentEncoding() in supabase/functions/_shared/crawl/url-normalize.ts.
create or replace function app_private.normalize_percent_encoding(p_value text)
returns text
language sql
immutable
set search_path = ''
as $$
  select coalesce(string_agg(
    case
      when token.part ~ '^%[0-9A-Fa-f]{2}$' then (
        select case when decoded ~ '^[A-Za-z0-9._~-]$' then decoded else upper(token.part) end
        from (select chr(('x' || substr(token.part, 2))::bit(8)::integer) as decoded) as d)
      else token.part
    end, '' order by token.ordinal), '')
  from regexp_matches(p_value, '(%[0-9A-Fa-f]{2}|[^%]+|%)', 'g') with ordinality as match(parts, ordinal),
    lateral (select match.parts[1] as part, match.ordinal) as token;
$$;

create or replace function app_private.crawl_seed_url(p_normalized_url text)
returns text
language sql
immutable
set search_path = ''
as $$
  select app_private.normalize_percent_encoding(
    case when p_normalized_url ~ '^https?://[^/?#]+$' then p_normalized_url || '/' else p_normalized_url end);
$$;

revoke all on function app_private.normalize_percent_encoding(text) from public, anon, authenticated;
revoke all on function app_private.crawl_seed_url(text) from public, anon, authenticated;
grant execute on function app_private.normalize_percent_encoding(text) to service_role;
grant execute on function app_private.crawl_seed_url(text) to service_role;

-- ---------------------------------------------------------------------------
-- Schema additions
-- ---------------------------------------------------------------------------

alter table public.analysis_crawl_urls
  add column lease_key text check (lease_key is null or length(lease_key) between 1 and 200);
alter table public.analysis_crawl_urls drop constraint analysis_crawl_urls_skip_reason_check;
alter table public.analysis_crawl_urls add constraint analysis_crawl_urls_skip_reason_check check (
  skip_reason is null or skip_reason in (
    'robots', 'out_of_scope', 'depth', 'limit', 'budget', 'non_html', 'duplicate_redirect',
    'provider_unavailable', 'time_limit', 'step_limit'
  ));
create index analysis_crawl_urls_lease_key_idx on public.analysis_crawl_urls (run_id, lease_key)
  where lease_key is not null;

alter table public.provider_usage drop constraint provider_usage_outcome_check;
alter table public.provider_usage add constraint provider_usage_outcome_check
  check (outcome in ('pending', 'succeeded', 'failed', 'unknown'));
-- reported: the provider said so. estimated: derived from the provider's documented billing
-- rule. unknown: no basis (for example the request may or may not have been processed).
alter table public.provider_usage
  add column credits_basis text not null default 'unknown' check (credits_basis in ('reported', 'estimated', 'unknown'));
update public.provider_usage set credits_basis = 'reported' where credits_used is not null;
create index provider_usage_run_pending_idx on public.provider_usage (run_id) where outcome = 'pending';

-- robots.txt as fetched for each origin of a run, so every step evaluates the same rules.
-- robots.txt is a public policy file, not page content; it is capped at the fetch limit.
create table public.analysis_crawl_robots (
  run_id uuid not null,
  project_id uuid not null,
  organization_id uuid not null,
  origin text not null check (origin ~ '^https?://[^/?#]+$' and length(origin) <= 300),
  status text not null check (status in ('found', 'not_found', 'error')),
  error_code text check (error_code is null or error_code ~ '^[A-Z0-9_]{1,64}$'),
  http_status integer check (http_status is null or http_status between 100 and 599),
  crawl_delay_ms integer not null check (crawl_delay_ms >= 1000),
  crawl_delay_exceeded boolean not null default false,
  body text check (body is null or length(body) <= 512000),
  sitemaps text[] not null default '{}' check (cardinality(sitemaps) <= 50),
  fetched_at timestamptz not null default now(),
  primary key (run_id, origin),
  constraint analysis_crawl_robots_body check ((status = 'found') = (body is not null)),
  foreign key (run_id, project_id, organization_id)
    references public.analysis_runs (id, project_id, organization_id) on delete cascade
);
alter table public.analysis_crawl_robots enable row level security;
alter table public.analysis_crawl_robots force row level security;
create policy "organization members can read analysis_crawl_robots" on public.analysis_crawl_robots
  for select to authenticated
  using (exists (
    select 1 from public.organization_members as member
    where member.organization_id = analysis_crawl_robots.organization_id
      and member.user_id = (select auth.jwt() ->> 'sub')
  ));
revoke all on public.analysis_crawl_robots from public, anon, authenticated;
grant select on public.analysis_crawl_robots to authenticated;
grant select, insert, update, delete on public.analysis_crawl_robots to service_role;

-- ---------------------------------------------------------------------------
-- Run creation: canonical seed and the 300-page ceiling
-- ---------------------------------------------------------------------------

create or replace function public.create_analysis_run(p_project_id uuid, p_actor_user_id text, p_scope text default 'homepage')
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  project_row public.projects%rowtype;
  active_run public.analysis_runs%rowtype;
  new_run public.analysis_runs%rowtype;
  limits record;
  remaining integer;
  page_limit integer;
  seed_url text;
begin
  if p_scope is null or p_scope not in ('homepage', 'site') then
    raise exception 'Unknown analysis scope' using errcode = '22023';
  end if;
  if p_actor_user_id is null or length(btrim(p_actor_user_id)) = 0 then
    raise exception 'Authentication is required' using errcode = '28000';
  end if;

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
    return jsonb_build_object('run_id', active_run.id, 'created', false, 'page_limit', active_run.page_limit);
  end if;

  perform 1 from public.organizations where id = project_row.organization_id for update;

  select * into limits from app_private.analysis_limits(project_row.organization_id);
  if (select count(*) from public.analysis_runs
      where organization_id = project_row.organization_id and created_at > now() - interval '1 day')
     >= limits.max_runs_per_day then
    raise exception 'Daily analysis limit reached (% runs per day)', limits.max_runs_per_day using errcode = 'AL001';
  end if;
  if p_scope = 'site' and (select count(*) from public.analysis_runs
      where organization_id = project_row.organization_id and scope = 'site'
        and created_at > now() - interval '1 day') >= limits.max_site_runs_per_day then
    raise exception 'Daily site analysis limit reached (% runs per day)', limits.max_site_runs_per_day
      using errcode = 'AL003';
  end if;
  remaining := app_private.provider_budget_remaining(project_row.organization_id,
    limits.max_firecrawl_requests_per_30_days);
  if remaining < 1 then
    raise exception 'Website fetch limit reached (% requests per 30 days)',
      limits.max_firecrawl_requests_per_30_days using errcode = 'AL002';
  end if;
  -- 300 is a temporary hard ceiling (one Inngest run per crawl); the worker may stop earlier.
  page_limit := case when p_scope = 'site' then least(limits.max_pages_per_site_run, remaining, 300) else 1 end;

  insert into public.analysis_runs (project_id, organization_id, requested_by, scope, page_limit, engine_version)
  values (project_row.id, project_row.organization_id, p_actor_user_id, p_scope, page_limit,
          case when p_scope = 'site' then 'v2' else 'v1' end)
  returning * into new_run;

  insert into public.crawl_budget_reservations (run_id, project_id, organization_id, reserved)
  values (new_run.id, new_run.project_id, new_run.organization_id, page_limit);

  if p_scope = 'site' then
    insert into public.analysis_crawl_configs (run_id, project_id, organization_id, max_pages, max_depth)
    values (new_run.id, new_run.project_id, new_run.organization_id, page_limit, 5);
    seed_url := app_private.crawl_seed_url(project_row.normalized_url);
    insert into public.analysis_crawl_urls (run_id, project_id, organization_id, url, normalized_url, url_hash, source, depth)
    values (new_run.id, new_run.project_id, new_run.organization_id, seed_url, seed_url,
            sha256(convert_to(seed_url, 'UTF8')), 'seed', 0);
  end if;

  insert into public.analysis_dispatch_outbox (run_id, event_name, event_id)
  values (new_run.id, 'analysis/run.requested', 'analysis-run-' || new_run.id::text);

  return jsonb_build_object('run_id', new_run.id, 'created', true, 'page_limit', page_limit);
end;
$$;

-- ---------------------------------------------------------------------------
-- Discovery outcome and robots policies
-- ---------------------------------------------------------------------------

create or replace function public.record_crawl_discovery(
  p_run_id uuid, p_robots_status text, p_sitemap_urls_found integer, p_crawl_delay_ms integer
)
returns void
language plpgsql
set search_path = ''
as $$
begin
  perform app_private.lock_crawling_run(p_run_id, array['discovering']);
  update public.analysis_runs
  set robots_status = p_robots_status, sitemap_urls_found = p_sitemap_urls_found, heartbeat_at = now()
  where id = p_run_id;
  update public.analysis_crawl_configs set crawl_delay_ms = p_crawl_delay_ms where run_id = p_run_id;
end;
$$;

-- Stores the first policy fetched for an origin; later calls for the same origin change nothing.
create or replace function public.save_crawl_robots(p_run_id uuid, p_policy jsonb)
returns void
language plpgsql
set search_path = ''
as $$
declare
  run_row public.analysis_runs%rowtype;
begin
  run_row := app_private.lock_crawling_run(p_run_id, array['discovering', 'fetching']);
  insert into public.analysis_crawl_robots (run_id, project_id, organization_id, origin, status, error_code,
    http_status, crawl_delay_ms, crawl_delay_exceeded, body, sitemaps)
  values (run_row.id, run_row.project_id, run_row.organization_id, p_policy ->> 'origin', p_policy ->> 'status',
    p_policy ->> 'error_code', (p_policy ->> 'http_status')::integer, (p_policy ->> 'crawl_delay_ms')::integer,
    coalesce((p_policy ->> 'crawl_delay_exceeded')::boolean, false), p_policy ->> 'body',
    coalesce(app_private.jsonb_text_array(p_policy -> 'sitemaps'), '{}'))
  on conflict (run_id, origin) do nothing;
end;
$$;

-- ---------------------------------------------------------------------------
-- Frontier: idempotent claim and stop reasons
-- ---------------------------------------------------------------------------

drop function public.claim_crawl_urls(uuid, integer);
-- With p_lease_key, a URL already leased under that key is returned again instead of claiming a
-- new one, so a retried step processes the same URL and draws no extra budget.
create function public.claim_crawl_urls(p_run_id uuid, p_limit integer, p_lease_key text default null)
returns table (id uuid, url text, normalized_url text, depth smallint, attempts smallint)
language plpgsql
set search_path = ''
as $$
#variable_conflict use_column
declare
  run_row public.analysis_runs%rowtype;
  reservation public.crawl_budget_reservations%rowtype;
  allowed integer;
  leased_ids uuid[];
begin
  run_row := app_private.lock_crawling_run(p_run_id, array['fetching']);
  if p_lease_key is not null and exists (
    select 1 from public.analysis_crawl_urls as c
    where c.run_id = p_run_id and c.lease_key = p_lease_key and c.status = 'leased'
  ) then
    return query
    select c.id, c.url, c.normalized_url, c.depth, c.attempts from public.analysis_crawl_urls as c
    where c.run_id = p_run_id and c.lease_key = p_lease_key and c.status = 'leased'
    order by c.depth, c.seq;
    return;
  end if;

  select * into reservation from public.crawl_budget_reservations as r where r.run_id = p_run_id for update;
  allowed := least(
    greatest(coalesce(p_limit, 0), 0), 50,
    reservation.reserved - reservation.requests_issued,
    run_row.page_limit - (select count(*)::integer from public.analysis_crawl_urls as c
                          where c.run_id = p_run_id and c.status in ('fetched', 'leased'))
  );
  if allowed is null or allowed <= 0 then
    return;
  end if;

  with picked as (
    select c.id from public.analysis_crawl_urls as c
    where c.run_id = p_run_id and c.status = 'pending'
    order by c.depth, c.seq
    limit allowed
    for update skip locked
  ), leased as (
    update public.analysis_crawl_urls as c
    set status = 'leased', lease_until = now() + interval '5 minutes', attempts = c.attempts + 1,
        lease_key = p_lease_key, updated_at = now()
    from picked
    where c.id = picked.id
    returning c.id
  )
  select array_agg(leased.id) into leased_ids from leased;

  update public.crawl_budget_reservations as r
  set requests_issued = r.requests_issued + coalesce(cardinality(leased_ids), 0)
  where r.run_id = p_run_id;
  update public.analysis_runs as run set heartbeat_at = now() where run.id = p_run_id;

  return query
  select c.id, c.url, c.normalized_url, c.depth, c.attempts
  from public.analysis_crawl_urls as c
  where c.id = any (coalesce(leased_ids, '{}'))
  order by c.depth, c.seq;
end;
$$;

-- Ends fetching early for a reason the worker decided (provider unavailable, time or step limit).
create or replace function public.skip_pending_crawl_urls(p_run_id uuid, p_reason text)
returns integer
language plpgsql
set search_path = ''
as $$
declare
  skipped integer;
begin
  if p_reason is null or p_reason not in ('provider_unavailable', 'time_limit', 'step_limit') then
    raise exception 'Unknown stop reason' using errcode = '22023';
  end if;
  perform app_private.lock_crawling_run(p_run_id, array['fetching']);
  update public.analysis_crawl_urls
  set status = 'skipped', skip_reason = p_reason, updated_at = now()
  where run_id = p_run_id and status = 'pending';
  get diagnostics skipped = row_count;
  perform app_private.refresh_crawl_counts(p_run_id);
  return skipped;
end;
$$;

-- ---------------------------------------------------------------------------
-- Provider usage: intent before the request, settlement after
-- ---------------------------------------------------------------------------

-- Records that a provider request is about to be sent. Earlier pending intents for the same
-- subject (same key prefix) belong to attempts that crashed before settling: they become unknown.
create or replace function public.begin_provider_request(p_run_id uuid, p_key text, p_key_prefix text)
returns void
language plpgsql
set search_path = ''
as $$
begin
  if p_key is null or p_key_prefix is null or left(p_key, length(p_key_prefix)) <> p_key_prefix then
    raise exception 'The request key must start with its prefix' using errcode = '22023';
  end if;
  perform app_private.lock_crawling_run(p_run_id, array['fetching']);
  update public.provider_usage
  set outcome = 'unknown'
  where run_id = p_run_id and outcome = 'pending' and idempotency_key <> p_key
    and left(idempotency_key, length(p_key_prefix)) = p_key_prefix;
  insert into public.provider_usage (organization_id, project_id, run_id, provider, operation, request_count,
    credits_used, outcome, idempotency_key, credits_basis)
  select run.organization_id, run.project_id, run.id, 'firecrawl', 'scrape', 1, null, 'pending', p_key, 'unknown'
  from public.analysis_runs as run where run.id = p_run_id
  on conflict (idempotency_key) do nothing;
end;
$$;

-- Records the result of a request. Only pending or unknown rows change; a final row never does,
-- except that an unknown credit basis may be refined.
create or replace function public.settle_provider_request(
  p_key text, p_outcome text, p_credits_used numeric, p_credits_basis text
)
returns void
language plpgsql
set search_path = ''
as $$
begin
  if p_outcome is null or p_outcome not in ('succeeded', 'failed', 'unknown') then
    raise exception 'Unknown outcome' using errcode = '22023';
  end if;
  if p_credits_basis is null or p_credits_basis not in ('reported', 'estimated', 'unknown') then
    raise exception 'Unknown credit basis' using errcode = '22023';
  end if;
  if (p_credits_used is null) <> (p_credits_basis = 'unknown') then
    raise exception 'Credits and their basis disagree' using errcode = '22023';
  end if;
  update public.provider_usage
  set outcome = case when outcome in ('pending', 'unknown') then p_outcome else outcome end,
      credits_used = p_credits_used,
      credits_basis = p_credits_basis
  where idempotency_key = p_key
    and (outcome in ('pending', 'unknown') or (credits_basis = 'unknown' and p_credits_basis <> 'unknown'));
end;
$$;

-- The page save (and the M2 writer) settle a pending intent with the same key.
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
    credits_used, outcome, idempotency_key, credits_basis
  )
  select run.organization_id, run.project_id, run.id, p_provider, p_operation, p_request_count,
    p_credits_used, p_outcome, p_idempotency_key, case when p_credits_used is null then 'unknown' else 'reported' end
  from public.analysis_runs as run
  where run.id = p_run_id
  on conflict (idempotency_key) do update
  set outcome = excluded.outcome, credits_used = excluded.credits_used, credits_basis = excluded.credits_basis
  where public.provider_usage.outcome in ('pending', 'unknown');
$$;

-- ---------------------------------------------------------------------------
-- Transitions: closing the frontier only when the crawl moves forward
-- ---------------------------------------------------------------------------

-- As in M4.1, except that the frontier is closed with limit/budget reasons only when the run
-- moves on to link verification. A run that fails or is cancelled while fetching keeps its
-- pending URLs as they were, and the run-end trigger closes leased ones as RUN_ENDED.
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
  reservation public.crawl_budget_reservations%rowtype;
begin
  select * into run_row from public.analysis_runs where id = p_run_id for update;
  if run_row.id is null then
    raise exception 'Analysis run not found' using errcode = 'P0002';
  end if;
  if run_row.status in ('succeeded', 'failed') and (run_row.status, run_row.stage) <> (p_status, p_stage) then
    raise exception 'Analysis run already finished as %', run_row.status using errcode = 'AT002';
  end if;
  if not app_private.analysis_transition_allowed(run_row.scope, run_row.status, run_row.stage, p_status, p_stage) then
    raise exception 'Invalid analysis transition %/% -> %/%',
      run_row.status, run_row.stage, p_status, p_stage using errcode = 'AT001';
  end if;

  if run_row.scope = 'site' and run_row.stage = 'fetching' and p_status = 'running' and p_stage <> 'fetching' then
    select * into reservation from public.crawl_budget_reservations where run_id = p_run_id;
    update public.analysis_crawl_urls
    set status = 'skipped',
        skip_reason = case when reservation.requests_issued >= reservation.reserved then 'budget' else 'limit' end,
        updated_at = now()
    where run_id = p_run_id and status = 'pending';
    update public.analysis_crawl_urls
    set status = 'failed', lease_until = null, last_error_code = 'NOT_COMPLETED', updated_at = now()
    where run_id = p_run_id and status = 'leased';
    perform app_private.refresh_crawl_counts(p_run_id);
    update public.analysis_runs
    set pages_total = (select count(*) from public.analysis_crawl_urls
                       where run_id = p_run_id and status in ('fetched', 'failed'))
    where id = p_run_id;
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
        then (select count(*) from public.analysis_findings where run_id = p_run_id) else findings_count end,
      partial = case when p_status = 'succeeded' and scope = 'site' then exists (
          select 1 from public.analysis_crawl_urls as crawl_url
          where crawl_url.run_id = p_run_id
            and (crawl_url.status = 'failed' or crawl_url.skip_reason in
                 ('limit', 'budget', 'provider_unavailable', 'time_limit', 'step_limit'))
        ) else partial end
  where id = p_run_id
  returning * into run_row;

  return jsonb_build_object(
    'id', run_row.id, 'project_id', run_row.project_id, 'organization_id', run_row.organization_id,
    'status', run_row.status, 'stage', run_row.stage
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Ending runs: cancellation, time limit, cleanup
-- ---------------------------------------------------------------------------

-- When a run finishes by any path: release its reservation, close leased URLs, and mark
-- requests whose result was never recorded as unknown.
create or replace function app_private.release_run_reservation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  update public.crawl_budget_reservations
  set status = 'released', released_at = now()
  where run_id = new.id and status = 'active';
  update public.analysis_crawl_urls
  set status = 'failed', lease_until = null, last_error_code = 'RUN_ENDED', updated_at = now()
  where run_id = new.id and status = 'leased';
  update public.provider_usage set outcome = 'unknown' where run_id = new.id and outcome = 'pending';
  return new;
end;
$$;

create or replace function public.cancel_analysis_run(p_run_id uuid, p_actor_user_id text)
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
  if not exists (
    select 1 from public.organization_members as member
    where member.organization_id = run_row.organization_id and member.user_id = p_actor_user_id
      and member.role in ('owner', 'admin', 'editor')
  ) then
    raise exception 'Not allowed to cancel this analysis' using errcode = '42501';
  end if;
  if run_row.status not in ('queued', 'running') then
    return jsonb_build_object('run_id', run_row.id, 'cancelled', false, 'status', run_row.status);
  end if;
  perform public.transition_analysis_run(p_run_id, 'failed', 'failed', 'RUN_CANCELLED', 'The analysis was cancelled.');
  return jsonb_build_object('run_id', run_row.id, 'cancelled', true, 'status', 'failed');
end;
$$;

-- As in M2, plus a hard time limit: a run still active 135 minutes after it started is ended even
-- if its heartbeat is fresh (the worker stops itself before Inngest's 2-hour finish timeout).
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
        when run.status = 'running' and run.started_at < now() - interval '135 minutes' then 'RUN_TIME_LIMIT'
        when run.status = 'running' then 'STALE_RUN'
        when outbox.status = 'sent' then 'WORKER_NOT_STARTED'
        else 'DISPATCH_FAILED'
      end as code
    from public.analysis_runs as run
    left join public.analysis_dispatch_outbox as outbox on outbox.run_id = run.id
    where (p_project_id is null or run.project_id = p_project_id)
      and (
        (run.status = 'running' and coalesce(run.heartbeat_at, run.started_at) < now() - interval '20 minutes')
        or (run.status = 'running' and run.started_at < now() - interval '135 minutes')
        or (run.status = 'queued' and run.created_at < now() - interval '45 minutes')
      )
    for update of run skip locked
  ), updated as (
    update public.analysis_runs as run
    set status = 'failed',
        stage = 'failed',
        error_code = stale.code,
        error_message = case stale.code
          when 'RUN_TIME_LIMIT' then 'The analysis exceeded its time limit and was ended.'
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

-- ---------------------------------------------------------------------------
-- Summary from stored rows
-- ---------------------------------------------------------------------------

create or replace function public.write_run_summary(p_run_id uuid)
returns void
language plpgsql
set search_path = ''
as $$
declare
  run_row public.analysis_runs%rowtype;
begin
  run_row := app_private.lock_crawling_run(p_run_id, array['aggregating']);
  insert into public.analysis_run_summaries (run_id, project_id, organization_id, pages_fetched, pages_failed,
    pages_skipped, findings_total, pages_with_findings, findings_by_severity, findings_by_category,
    pages_by_status_class, pages_by_indexability)
  select run_row.id, run_row.project_id, run_row.organization_id,
    (select count(*) from public.analysis_crawl_urls where run_id = p_run_id and status = 'fetched'),
    (select count(*) from public.analysis_crawl_urls where run_id = p_run_id and status = 'failed'),
    (select count(*) from public.analysis_crawl_urls where run_id = p_run_id and status = 'skipped'),
    (select count(*) from public.analysis_findings where run_id = p_run_id),
    (select count(distinct page_id) from public.analysis_findings where run_id = p_run_id and page_id is not null),
    coalesce((select jsonb_object_agg(severity, n) from (select severity, count(*) as n from public.analysis_findings
              where run_id = p_run_id group by severity) as s), '{}'),
    coalesce((select jsonb_object_agg(category, n) from (select category, count(*) as n from public.analysis_findings
              where run_id = p_run_id group by category) as c), '{}'),
    coalesce((select jsonb_object_agg(class, n) from (
              select coalesce((http_status / 100)::text || 'xx', 'unknown') as class, count(*) as n
              from public.analysis_pages where run_id = p_run_id group by 1) as h), '{}'),
    coalesce((select jsonb_object_agg(coalesce(indexability, 'not_collected'), n) from (
              select indexability, count(*) as n from public.analysis_pages where run_id = p_run_id group by 1) as i), '{}')
  on conflict (run_id) do update set
    pages_fetched = excluded.pages_fetched, pages_failed = excluded.pages_failed, pages_skipped = excluded.pages_skipped,
    findings_total = excluded.findings_total, pages_with_findings = excluded.pages_with_findings,
    findings_by_severity = excluded.findings_by_severity, findings_by_category = excluded.findings_by_category,
    pages_by_status_class = excluded.pages_by_status_class, pages_by_indexability = excluded.pages_by_indexability;
end;
$$;

-- Frontier counts by status (PostgREST caps row responses, so counting happens here).
create or replace function public.crawl_url_counts(p_run_id uuid)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'fetched', count(*) filter (where status = 'fetched'),
    'failed', count(*) filter (where status = 'failed'),
    'skipped', count(*) filter (where status = 'skipped'),
    'pending', count(*) filter (where status = 'pending'),
    'leased', count(*) filter (where status = 'leased'))
  from public.analysis_crawl_urls where run_id = p_run_id;
$$;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------

revoke all on function public.crawl_url_counts(uuid) from public, anon, authenticated;
grant execute on function public.crawl_url_counts(uuid) to service_role;

revoke all on function public.record_crawl_discovery(uuid, text, integer, integer) from public, anon, authenticated;
revoke all on function public.save_crawl_robots(uuid, jsonb) from public, anon, authenticated;
revoke all on function public.claim_crawl_urls(uuid, integer, text) from public, anon, authenticated;
revoke all on function public.skip_pending_crawl_urls(uuid, text) from public, anon, authenticated;
revoke all on function public.begin_provider_request(uuid, text, text) from public, anon, authenticated;
revoke all on function public.settle_provider_request(text, text, numeric, text) from public, anon, authenticated;
revoke all on function public.cancel_analysis_run(uuid, text) from public, anon, authenticated;
revoke all on function public.write_run_summary(uuid) from public, anon, authenticated;

grant execute on function public.record_crawl_discovery(uuid, text, integer, integer) to service_role;
grant execute on function public.save_crawl_robots(uuid, jsonb) to service_role;
grant execute on function public.claim_crawl_urls(uuid, integer, text) to service_role;
grant execute on function public.skip_pending_crawl_urls(uuid, text) to service_role;
grant execute on function public.begin_provider_request(uuid, text, text) to service_role;
grant execute on function public.settle_provider_request(text, text, numeric, text) to service_role;
grant execute on function public.cancel_analysis_run(uuid, text) to service_role;
grant execute on function public.write_run_summary(uuid) to service_role;
