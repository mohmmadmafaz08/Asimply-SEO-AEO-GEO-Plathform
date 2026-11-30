-- M4.1 (functions): site-run state machine, budget reservations, frontier operations and
-- the page save. All service-role only. Homepage runs keep their M2 path and signatures.

-- ---------------------------------------------------------------------------
-- Configuration and state machine (still defined once, here)
-- ---------------------------------------------------------------------------

drop function app_private.analysis_limits(uuid);
create function app_private.analysis_limits(p_organization_id uuid)
returns table (
  max_runs_per_day integer,
  max_firecrawl_requests_per_30_days integer,
  max_site_runs_per_day integer,
  max_pages_per_site_run integer
)
language sql
stable
set search_path = ''
as $$
  select
    coalesce(l.max_analysis_runs_per_day, 20),
    coalesce(l.max_firecrawl_requests_per_30_days, 300),
    coalesce(l.max_site_runs_per_day, 5),
    coalesce(l.max_pages_per_site_run, 10)
  from (select 1) as defaults
  left join public.organization_usage_limits as l on l.organization_id = p_organization_id;
$$;

drop function app_private.analysis_transition_allowed(text, text, text, text);
create function app_private.analysis_transition_allowed(
  p_scope text, p_from_status text, p_from_stage text, p_to_status text, p_to_stage text
)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select (p_from_status, p_from_stage) = (p_to_status, p_to_stage)
    or (p_scope = 'homepage' and (p_from_status, p_from_stage, p_to_status, p_to_stage) in (
      ('queued', 'queued', 'running', 'fetching'),
      ('running', 'fetching', 'running', 'analysing'),
      ('running', 'analysing', 'running', 'saving'),
      ('running', 'saving', 'succeeded', 'completed')
    ))
    or (p_scope = 'site' and (p_from_status, p_from_stage, p_to_status, p_to_stage) in (
      ('queued', 'queued', 'running', 'discovering'),
      ('running', 'discovering', 'running', 'fetching'),
      ('running', 'fetching', 'running', 'verifying_links'),
      ('running', 'verifying_links', 'running', 'aggregating'),
      ('running', 'aggregating', 'running', 'saving'),
      ('running', 'saving', 'succeeded', 'completed')
    ))
    or (p_from_status in ('queued', 'running') and (p_to_status, p_to_stage) = ('failed', 'failed'));
$$;

revoke all on function app_private.analysis_limits(uuid) from public, anon, authenticated;
revoke all on function app_private.analysis_transition_allowed(text, text, text, text, text)
  from public, anon, authenticated;
grant execute on function app_private.analysis_limits(uuid) to service_role;
grant execute on function app_private.analysis_transition_allowed(text, text, text, text, text) to service_role;

-- Requests still available to an organization. The caller must hold the organization row
-- lock, so concurrent reservations are serialized.
create or replace function app_private.provider_budget_remaining(p_organization_id uuid, p_limit integer)
returns integer
language sql
stable
set search_path = ''
as $$
  select p_limit
    - coalesce((select sum(usage.request_count)::integer from public.provider_usage as usage
                where usage.organization_id = p_organization_id and usage.provider = 'firecrawl'
                  and usage.created_at > now() - interval '30 days'), 0)
    - coalesce((select sum(greatest(reservation.reserved - coalesce((
                  select sum(usage.request_count)::integer from public.provider_usage as usage
                  where usage.run_id = reservation.run_id), 0), 0))::integer
                from public.crawl_budget_reservations as reservation
                where reservation.organization_id = p_organization_id and reservation.status = 'active'), 0);
$$;
revoke all on function app_private.provider_budget_remaining(uuid, integer) from public, anon, authenticated;
grant execute on function app_private.provider_budget_remaining(uuid, integer) to service_role;

-- A finished run (any path: transition, stale reconciler, dispatch failure) releases its reservation.
create or replace function app_private.release_run_reservation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  update public.crawl_budget_reservations
  set status = 'released', released_at = now()
  where run_id = new.id and status = 'active';
  return new;
end;
$$;
revoke all on function app_private.release_run_reservation() from public, anon, authenticated, service_role;
create trigger release_run_reservation
  after update of status on public.analysis_runs
  for each row when (new.status in ('succeeded', 'failed') and old.status not in ('succeeded', 'failed'))
  execute function app_private.release_run_reservation();

-- Recounts frontier outcomes onto the run (the frontier is the source of truth).
create or replace function app_private.refresh_crawl_counts(p_run_id uuid)
returns void
language sql
set search_path = ''
as $$
  update public.analysis_runs as run
  set pages_failed = counts.failed, pages_skipped = counts.skipped, heartbeat_at = now()
  from (
    select count(*) filter (where status = 'failed')::integer as failed,
           count(*) filter (where status = 'skipped')::integer as skipped
    from public.analysis_crawl_urls where run_id = p_run_id
  ) as counts
  where run.id = p_run_id;
$$;
revoke all on function app_private.refresh_crawl_counts(uuid) from public, anon, authenticated;
grant execute on function app_private.refresh_crawl_counts(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- Run creation and transitions
-- ---------------------------------------------------------------------------

drop function public.create_analysis_run(uuid, text);
create function public.create_analysis_run(p_project_id uuid, p_actor_user_id text, p_scope text default 'homepage')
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
    return jsonb_build_object('run_id', active_run.id, 'created', false, 'page_limit', active_run.page_limit);
  end if;

  -- Serializes budget decisions across all projects of the organization.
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
  page_limit := case when p_scope = 'site' then least(limits.max_pages_per_site_run, remaining) else 1 end;

  insert into public.analysis_runs (project_id, organization_id, requested_by, scope, page_limit, engine_version)
  values (project_row.id, project_row.organization_id, p_actor_user_id, p_scope, page_limit,
          case when p_scope = 'site' then 'v2' else 'v1' end)
  returning * into new_run;

  insert into public.crawl_budget_reservations (run_id, project_id, organization_id, reserved)
  values (new_run.id, new_run.project_id, new_run.organization_id, page_limit);

  if p_scope = 'site' then
    insert into public.analysis_crawl_configs (run_id, project_id, organization_id, max_pages, max_depth)
    values (new_run.id, new_run.project_id, new_run.organization_id, page_limit, 5);
    -- A bare origin gets a "/" path, as the crawler's URL normalizer produces.
    seed_url := case when project_row.normalized_url ~ '^https?://[^/?#]+$'
                     then project_row.normalized_url || '/' else project_row.normalized_url end;
    insert into public.analysis_crawl_urls (run_id, project_id, organization_id, url, normalized_url, url_hash, source, depth)
    values (new_run.id, new_run.project_id, new_run.organization_id, seed_url, seed_url,
            sha256(convert_to(seed_url, 'UTF8')), 'seed', 0);
  end if;

  insert into public.analysis_dispatch_outbox (run_id, event_name, event_id)
  values (new_run.id, 'analysis/run.requested', 'analysis-run-' || new_run.id::text);

  return jsonb_build_object('run_id', new_run.id, 'created', true, 'page_limit', page_limit);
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

  -- Leaving the fetch stage closes the frontier: unclaimed URLs are skipped (budget or page
  -- limit), and URLs still leased never completed.
  if run_row.scope = 'site' and run_row.stage = 'fetching' and p_stage <> 'fetching' then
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
            and (crawl_url.status = 'failed' or crawl_url.skip_reason in ('limit', 'budget'))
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
-- Frontier
-- ---------------------------------------------------------------------------

-- Locks a run that may still change its frontier and returns it, or raises AT002.
create or replace function app_private.lock_crawling_run(p_run_id uuid, p_stages text[])
returns public.analysis_runs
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
  if run_row.scope <> 'site' or run_row.status <> 'running' or not (run_row.stage = any (p_stages)) then
    raise exception 'Analysis run is not crawling' using errcode = 'AT002';
  end if;
  return run_row;
end;
$$;
revoke all on function app_private.lock_crawling_run(uuid, text[]) from public, anon, authenticated;
grant execute on function app_private.lock_crawling_run(uuid, text[]) to service_role;

-- Adds discovered URLs once per run. Each entry: url, normalized_url, url_hash (hex sha-256
-- of normalized_url), source, depth, optional skip_reason and discovered_from_page_id.
-- Beyond the configured depth a URL is kept as skipped; beyond the frontier cap it is not added.
create or replace function public.enqueue_crawl_urls(p_run_id uuid, p_urls jsonb)
returns integer
language plpgsql
set search_path = ''
as $$
declare
  run_row public.analysis_runs%rowtype;
  config public.analysis_crawl_configs%rowtype;
  capacity integer;
  inserted integer;
begin
  if jsonb_typeof(p_urls) is distinct from 'array' or jsonb_array_length(p_urls) > 1000 then
    raise exception 'URLs must be an array of at most 1000 entries' using errcode = '22023';
  end if;
  run_row := app_private.lock_crawling_run(p_run_id, array['discovering', 'fetching']);
  if exists (
    select 1 from jsonb_array_elements(p_urls) as entry
    where jsonb_typeof(entry) <> 'object'
      or not coalesce(entry ->> 'url' ~ '^https?://' and length(entry ->> 'url') <= 2048, false)
      or not coalesce(entry ->> 'normalized_url' ~ '^https?://' and length(entry ->> 'normalized_url') <= 2048, false)
      or not coalesce(entry ->> 'url_hash' ~ '^[0-9a-f]{64}$', false)
      or not coalesce(entry ->> 'source' in ('sitemap', 'link', 'redirect'), false)
      or not (case when entry ->> 'depth' ~ '^[0-9]{1,3}$' then (entry ->> 'depth')::integer <= 100 else false end)
      or not coalesce(entry ->> 'skip_reason' in ('robots', 'out_of_scope', 'non_html', 'duplicate_redirect'),
                      entry ->> 'skip_reason' is null)
  ) then
    raise exception 'Invalid frontier entry' using errcode = '22023';
  end if;

  select * into config from public.analysis_crawl_configs where run_id = p_run_id;
  capacity := greatest(config.max_frontier_urls
    - (select count(*)::integer from public.analysis_crawl_urls where run_id = p_run_id), 0);

  insert into public.analysis_crawl_urls (
    run_id, project_id, organization_id, url, normalized_url, url_hash, source, depth, status, skip_reason,
    discovered_from_page_id
  )
  select run_row.id, run_row.project_id, run_row.organization_id,
    entry ->> 'url', entry ->> 'normalized_url', decode(entry ->> 'url_hash', 'hex'), entry ->> 'source',
    (entry ->> 'depth')::smallint,
    case when entry ->> 'skip_reason' is not null or (entry ->> 'depth')::integer > config.max_depth
         then 'skipped' else 'pending' end,
    coalesce(entry ->> 'skip_reason', case when (entry ->> 'depth')::integer > config.max_depth then 'depth' end),
    (entry ->> 'discovered_from_page_id')::uuid
  from jsonb_array_elements(p_urls) with ordinality as item(entry, ordinal)
  where not exists (
    select 1 from public.analysis_crawl_urls as known
    where known.run_id = p_run_id and known.url_hash = decode(item.entry ->> 'url_hash', 'hex')
  )
  order by item.ordinal
  limit capacity
  on conflict (run_id, url_hash) do nothing;
  get diagnostics inserted = row_count;

  update public.analysis_runs set heartbeat_at = now() where id = p_run_id;
  return inserted;
end;
$$;

-- Leases up to p_limit pending URLs (shallowest first, then discovery order). Each claim is one
-- provider request taken from the run's reservation; claims stop at the reservation and at
-- the page limit, so the budget is enforced here and not only at run creation.
create or replace function public.claim_crawl_urls(p_run_id uuid, p_limit integer)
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
    set status = 'leased', lease_until = now() + interval '5 minutes', attempts = c.attempts + 1, updated_at = now()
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

-- Ends a leased URL without a page: 'retry' (back to pending while attempts remain),
-- 'failed' (p_code = error code) or 'skipped' (p_code = skip reason, e.g. non_html).
create or replace function public.complete_crawl_url(p_run_id uuid, p_url_id uuid, p_outcome text, p_code text)
returns text
language plpgsql
set search_path = ''
as $$
declare
  crawl_url public.analysis_crawl_urls%rowtype;
  next_status text;
begin
  if p_outcome is null or p_outcome not in ('retry', 'failed', 'skipped') then
    raise exception 'Unknown crawl outcome' using errcode = '22023';
  end if;
  perform app_private.lock_crawling_run(p_run_id, array['fetching']);
  select * into crawl_url from public.analysis_crawl_urls where id = p_url_id and run_id = p_run_id for update;
  if crawl_url.id is null then
    raise exception 'Crawl URL not found' using errcode = 'P0002';
  end if;
  if crawl_url.status in ('fetched', 'failed', 'skipped') then
    return crawl_url.status;
  end if;

  next_status := case
    when p_outcome = 'retry' and crawl_url.attempts < 3 then 'pending'
    when p_outcome = 'skipped' then 'skipped'
    else 'failed'
  end;
  update public.analysis_crawl_urls
  set status = next_status,
      lease_until = null,
      skip_reason = case when next_status = 'skipped' then p_code end,
      last_error_code = case when next_status <> 'skipped' then p_code else last_error_code end,
      updated_at = now()
  where id = p_url_id;
  perform app_private.refresh_crawl_counts(p_run_id);
  return next_status;
end;
$$;

-- Returns expired leases to the frontier (or fails them after the last attempt).
create or replace function public.release_expired_crawl_leases(p_run_id uuid default null)
returns integer
language plpgsql
set search_path = ''
as $$
declare
  released integer;
begin
  update public.analysis_crawl_urls
  set status = case when attempts >= 3 then 'failed' else 'pending' end,
      last_error_code = case when attempts >= 3 then 'LEASE_EXPIRED' else last_error_code end,
      lease_until = null,
      updated_at = now()
  where status = 'leased' and lease_until < now() and (p_run_id is null or run_id = p_run_id);
  get diagnostics released = row_count;
  return released;
end;
$$;

-- ---------------------------------------------------------------------------
-- Page save: page, evidence and usage in one transaction
-- ---------------------------------------------------------------------------

create or replace function app_private.jsonb_text_array(p_value jsonb)
returns text[]
language sql
immutable
set search_path = ''
as $$
  select case when p_value is null or jsonb_typeof(p_value) = 'null' then null
              else array(select jsonb_array_elements_text(p_value)) end;
$$;
revoke all on function app_private.jsonb_text_array(jsonb) from public, anon, authenticated;
grant execute on function app_private.jsonb_text_array(jsonb) to service_role;

create or replace function public.save_crawled_page(
  p_run_id uuid,
  p_crawl_url_id uuid,
  p_page jsonb,
  p_credits_used numeric,
  p_usage_key text
)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  run_row public.analysis_runs%rowtype;
  crawl_url public.analysis_crawl_urls%rowtype;
  new_page_id uuid;
begin
  if jsonb_typeof(p_page) is distinct from 'object' then
    raise exception 'Page must be an object' using errcode = '22023';
  end if;
  if coalesce(jsonb_array_length(p_page -> 'links'), 0) > 500
    or coalesce(jsonb_array_length(p_page -> 'headings'), 0) > 200
    or coalesce(jsonb_array_length(p_page -> 'images'), 0) > 200
    or coalesce(jsonb_array_length(p_page -> 'questions'), 0) > 100
    or coalesce(jsonb_array_length(p_page -> 'entities'), 0) > 50
    or coalesce(jsonb_array_length(p_page -> 'structured_data'), 0) > 50 then
    raise exception 'Page evidence exceeds its bounds' using errcode = '22023';
  end if;
  run_row := app_private.lock_crawling_run(p_run_id, array['fetching']);
  select * into crawl_url from public.analysis_crawl_urls where id = p_crawl_url_id and run_id = p_run_id for update;
  if crawl_url.id is null then
    raise exception 'Crawl URL not found' using errcode = 'P0002';
  end if;
  if crawl_url.status = 'fetched' then
    return crawl_url.page_id;
  end if;

  insert into public.analysis_pages (
    run_id, project_id, organization_id, url, normalized_url, url_hash, depth, source, final_url, http_status,
    fetch_status, title, meta_description, lang, canonical_url, canonical_kind, meta_robots, x_robots_tag,
    indexability, indexability_reasons, hreflang, h1_count, word_count, internal_link_count, external_link_count,
    content_hash, simhash, structured_data_types, redirect_chain, social, head_source, head_source_differs,
    content_stats, signal_status, headings
  )
  values (
    run_row.id, run_row.project_id, run_row.organization_id, crawl_url.url, crawl_url.normalized_url,
    crawl_url.url_hash, crawl_url.depth, crawl_url.source, p_page ->> 'final_url', (p_page ->> 'http_status')::integer,
    coalesce(p_page ->> 'fetch_status', 'fetched'), p_page ->> 'title', p_page ->> 'meta_description', p_page ->> 'lang',
    p_page ->> 'canonical_url', p_page ->> 'canonical_kind', p_page ->> 'meta_robots', p_page ->> 'x_robots_tag',
    p_page ->> 'indexability', app_private.jsonb_text_array(p_page -> 'indexability_reasons'), p_page -> 'hreflang',
    (p_page ->> 'h1_count')::smallint, coalesce((p_page ->> 'word_count')::integer, 0),
    coalesce((p_page ->> 'internal_link_count')::integer, 0), coalesce((p_page ->> 'external_link_count')::integer, 0),
    decode(p_page ->> 'content_hash', 'hex'), (p_page ->> 'simhash')::bigint,
    app_private.jsonb_text_array(p_page -> 'structured_data_types'), p_page -> 'redirect_chain', p_page -> 'social',
    p_page -> 'head_source', app_private.jsonb_text_array(p_page -> 'head_source_differs'), p_page -> 'content_stats',
    p_page -> 'signal_status',
    coalesce((select jsonb_agg(jsonb_build_object('level', (h ->> 'level')::integer, 'text', h ->> 'text') order by ordinal)
              from jsonb_array_elements(p_page -> 'headings') with ordinality as item(h, ordinal)), '[]'::jsonb)
  )
  on conflict (run_id, url) do nothing
  returning id into new_page_id;

  if new_page_id is null then
    -- Same URL already saved through another frontier entry (e.g. a redirect target).
    select id into new_page_id from public.analysis_pages where run_id = p_run_id and url = crawl_url.url;
  else
    insert into public.analysis_page_headings (page_id, position, run_id, project_id, organization_id, level, text,
      in_landmark, is_question)
    select new_page_id, ordinal - 1, run_row.id, run_row.project_id, run_row.organization_id, (h ->> 'level')::smallint,
      coalesce(h ->> 'text', ''), coalesce(h ->> 'in_landmark', 'none'), coalesce((h ->> 'is_question')::boolean, false)
    from jsonb_array_elements(coalesce(p_page -> 'headings', '[]')) with ordinality as item(h, ordinal);

    insert into public.analysis_page_links (run_id, project_id, organization_id, page_id, to_url, to_url_hash,
      is_internal, is_fragment, rel, target_blank, anchor_text, in_landmark, occurrences)
    select run_row.id, run_row.project_id, run_row.organization_id, new_page_id, l ->> 'to_url',
      decode(l ->> 'to_url_hash', 'hex'), (l ->> 'is_internal')::boolean, coalesce((l ->> 'is_fragment')::boolean, false),
      coalesce(app_private.jsonb_text_array(l -> 'rel'), '{}'), coalesce((l ->> 'target_blank')::boolean, false),
      l ->> 'anchor_text', coalesce(l ->> 'in_landmark', 'none'), coalesce((l ->> 'occurrences')::integer, 1)
    from jsonb_array_elements(coalesce(p_page -> 'links', '[]')) as l;

    insert into public.analysis_page_images (page_id, position, run_id, project_id, organization_id, src, src_kind,
      alt, width, height, loading, in_landmark, is_external)
    select new_page_id, ordinal - 1, run_row.id, run_row.project_id, run_row.organization_id, i ->> 'src',
      coalesce(i ->> 'src_kind', case when i ->> 'src' is null then 'missing' else 'url' end), i ->> 'alt',
      (i ->> 'width')::integer, (i ->> 'height')::integer, i ->> 'loading', coalesce(i ->> 'in_landmark', 'none'),
      coalesce((i ->> 'is_external')::boolean, false)
    from jsonb_array_elements(coalesce(p_page -> 'images', '[]')) with ordinality as item(i, ordinal);

    insert into public.analysis_page_questions (page_id, position, run_id, project_id, organization_id, source_kind,
      question, answer_present, answer_words, in_faq_section)
    select new_page_id, ordinal - 1, run_row.id, run_row.project_id, run_row.organization_id, q ->> 'source_kind',
      q ->> 'question', (q ->> 'answer_present')::boolean, (q ->> 'answer_words')::integer,
      coalesce((q ->> 'in_faq_section')::boolean, false)
    from jsonb_array_elements(coalesce(p_page -> 'questions', '[]')) with ordinality as item(q, ordinal);

    insert into public.analysis_entity_observations (page_id, position, run_id, project_id, organization_id, kind,
      value, source, observed_in)
    select new_page_id, ordinal - 1, run_row.id, run_row.project_id, run_row.organization_id, e ->> 'kind',
      e ->> 'value', e ->> 'source', e ->> 'observed_in'
    from jsonb_array_elements(coalesce(p_page -> 'entities', '[]')) with ordinality as item(e, ordinal);

    insert into public.analysis_structured_data (page_id, observed_in, position, run_id, project_id, organization_id,
      format, types, parse_ok, error, item_count, property_keys)
    select new_page_id, s ->> 'observed_in',
      (row_number() over (partition by s ->> 'observed_in' order by ordinal) - 1)::smallint,
      run_row.id, run_row.project_id, run_row.organization_id, s ->> 'format',
      coalesce(app_private.jsonb_text_array(s -> 'types'), '{}'), (s ->> 'parse_ok')::boolean, s ->> 'error',
      coalesce((s ->> 'item_count')::integer, 0), coalesce(app_private.jsonb_text_array(s -> 'property_keys'), '{}')
    from jsonb_array_elements(coalesce(p_page -> 'structured_data', '[]')) with ordinality as item(s, ordinal);

    update public.analysis_runs set pages_done = pages_done + 1 where id = p_run_id;
  end if;

  perform public.record_provider_usage(p_run_id, 'firecrawl', 'scrape', 1, p_credits_used, 'succeeded', p_usage_key);
  update public.analysis_crawl_urls
  set status = 'fetched', page_id = new_page_id, lease_until = null, updated_at = now()
  where id = p_crawl_url_id;
  update public.analysis_runs set heartbeat_at = now() where id = p_run_id;
  return new_page_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants: backend operations are service-role only
-- ---------------------------------------------------------------------------

revoke all on function public.create_analysis_run(uuid, text, text) from public, anon, authenticated;
revoke all on function public.enqueue_crawl_urls(uuid, jsonb) from public, anon, authenticated;
revoke all on function public.claim_crawl_urls(uuid, integer) from public, anon, authenticated;
revoke all on function public.complete_crawl_url(uuid, uuid, text, text) from public, anon, authenticated;
revoke all on function public.release_expired_crawl_leases(uuid) from public, anon, authenticated;
revoke all on function public.save_crawled_page(uuid, uuid, jsonb, numeric, text) from public, anon, authenticated;

grant execute on function public.create_analysis_run(uuid, text, text) to service_role;
grant execute on function public.enqueue_crawl_urls(uuid, jsonb) to service_role;
grant execute on function public.claim_crawl_urls(uuid, integer) to service_role;
grant execute on function public.complete_crawl_url(uuid, uuid, text, text) to service_role;
grant execute on function public.release_expired_crawl_leases(uuid) to service_role;
grant execute on function public.save_crawled_page(uuid, uuid, jsonb, numeric, text) to service_role;
