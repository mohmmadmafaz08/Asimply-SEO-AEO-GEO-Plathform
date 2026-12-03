-- M4.5b: secure internal link verification.
--
-- After fetching, internal link targets that the crawl did not assess are checked with our own
-- pinned fetcher (status line and headers only). analysis_url_checks (M4.1, never written before)
-- becomes a small state machine per target:
--   pending -> leased -> done
--                     -> awaiting_confirmation -> leased -> done
-- A target is confirmed broken only when two observations at least 30 s apart both saw 404/410;
-- the database enforces that rule. Every HTTP request is counted on its check before it is sent.
-- All writes go through service-role functions that require the run to be in verifying_links.

alter table public.analysis_url_checks
  alter column method drop not null,
  alter column attempts set default 0,
  drop constraint analysis_url_checks_attempts_check,
  add constraint analysis_url_checks_attempts_check check (attempts between 0 and 2),
  add column state text not null default 'pending'
    check (state in ('pending', 'leased', 'awaiting_confirmation', 'done')),
  add column outcome text check (outcome is null or outcome in (
    'reachable', 'redirected', 'confirmed_broken', 'access_restricted', 'rate_limited', 'temporarily_unreachable',
    'robots_blocked', 'out_of_scope', 'budget_skipped', 'unchecked', 'inconclusive')),
  add column observations jsonb not null default '[]'
    check (jsonb_typeof(observations) = 'array' and jsonb_array_length(observations) <= 2),
  add column requests smallint not null default 0 check (requests between 0 and 20),
  add column lease_key text check (lease_key is null or length(lease_key) between 1 and 200),
  add column confirm_after timestamptz,
  add column linking_pages integer not null default 0 check (linking_pages >= 0),
  add constraint analysis_url_checks_done check ((state = 'done') = (outcome is not null)),
  add constraint analysis_url_checks_lease check ((state = 'leased') = (lease_key is not null)),
  add constraint analysis_url_checks_awaiting check (state <> 'awaiting_confirmation' or confirm_after is not null),
  add constraint analysis_url_checks_confirmed check (outcome is distinct from 'confirmed_broken' or jsonb_array_length(observations) = 2);
alter table public.analysis_url_checks alter column checked_at drop not null;
alter table public.analysis_url_checks alter column checked_at drop default;
create index analysis_url_checks_state_idx on public.analysis_url_checks (run_id, state, id);

comment on column public.analysis_url_checks.observations is
  'At most two observations (the second only to confirm a 404/410): outcome, method, status, head_status, '
  'final_url, hops, error, refused, requests, observed_at. No response bodies.';
comment on column public.analysis_url_checks.requests is
  'HTTP requests sent by our own fetcher for this target (HEAD, GET fallbacks and redirect hops). '
  'Not Firecrawl usage, which stays in provider_usage.';

alter table public.analysis_crawl_configs
  add column link_request_limit integer not null default 600 check (link_request_limit between 0 and 2000);

alter table public.analysis_run_summaries
  add column link_targets_eligible integer not null default 0 check (link_targets_eligible >= 0),
  add column link_targets_planned integer not null default 0 check (link_targets_planned >= 0),
  add column link_check_requests integer not null default 0 check (link_check_requests >= 0),
  add column link_checks_by_outcome jsonb not null default '{}' check (jsonb_typeof(link_checks_by_outcome) = 'object');

-- ---------------------------------------------------------------------------
-- Eligible targets and planning
-- ---------------------------------------------------------------------------

-- Distinct internal, non-fragment link targets on fetched pages of the run, minus URLs the crawl
-- already assessed (a fetched page, or a failed page attributed to the website).
create or replace function app_private.link_check_targets(p_run_id uuid)
returns table (url text, url_hash bytea, linking_pages integer)
language sql
stable
set search_path = ''
as $$
  select min(link.to_url), link.to_url_hash, count(distinct link.page_id)::integer
  from public.analysis_page_links as link
  join public.analysis_pages as page on page.id = link.page_id and page.fetch_status = 'fetched'
  where link.run_id = p_run_id and link.is_internal and not link.is_fragment
    and not exists (select 1 from public.analysis_pages as assessed
                    where assessed.run_id = p_run_id and assessed.url_hash = link.to_url_hash
                      and (assessed.fetch_status = 'fetched' or assessed.failure_attribution = 'website'))
  group by link.to_url_hash;
$$;
revoke all on function app_private.link_check_targets(uuid) from public, anon, authenticated;
grant execute on function app_private.link_check_targets(uuid) to service_role;

-- Inserts the targets to check once (most-linked first); a repeated call returns the planned count.
create or replace function public.plan_link_checks(p_run_id uuid, p_limit integer)
returns integer
language plpgsql
set search_path = ''
as $$
declare
  run_row public.analysis_runs%rowtype;
  planned integer;
begin
  if p_limit is null or p_limit < 0 then
    raise exception 'The link check limit must not be negative' using errcode = '22023';
  end if;
  run_row := app_private.lock_crawling_run(p_run_id, array['verifying_links']);
  select count(*) into planned from public.analysis_url_checks where run_id = p_run_id;
  if planned > 0 then
    return planned;
  end if;
  insert into public.analysis_url_checks (run_id, project_id, organization_id, url, url_hash, linking_pages)
  select run_row.id, run_row.project_id, run_row.organization_id, target.url, target.url_hash, target.linking_pages
  from app_private.link_check_targets(p_run_id) as target
  order by target.linking_pages desc, target.url
  limit least(p_limit, coalesce((select link_check_limit from public.analysis_crawl_configs where run_id = p_run_id), 200), 1000);
  get diagnostics planned = row_count;
  update public.analysis_runs set heartbeat_at = now() where id = p_run_id;
  return planned;
end;
$$;

-- ---------------------------------------------------------------------------
-- Claim, request accounting, observation
-- ---------------------------------------------------------------------------

-- The check held under this key (a retried step resumes it), else a confirmation that is due,
-- else (when allowed) the next new target.
create or replace function public.claim_link_check(p_run_id uuid, p_lease_key text, p_allow_new boolean)
returns table (id bigint, url text, observations integer, previous text)
language plpgsql
set search_path = ''
as $$
#variable_conflict use_column
declare
  chosen bigint;
begin
  if p_lease_key is null or length(p_lease_key) not between 1 and 200 then
    raise exception 'A lease key is required' using errcode = '22023';
  end if;
  perform app_private.lock_crawling_run(p_run_id, array['verifying_links']);
  select c.id into chosen from public.analysis_url_checks as c
  where c.run_id = p_run_id and c.state = 'leased' and c.lease_key = p_lease_key order by c.id limit 1;
  if chosen is null then
    select c.id into chosen from public.analysis_url_checks as c
    where c.run_id = p_run_id and c.state = 'awaiting_confirmation' and c.confirm_after <= now()
    order by c.confirm_after, c.id limit 1;
  end if;
  if chosen is null and coalesce(p_allow_new, false) then
    select c.id into chosen from public.analysis_url_checks as c
    where c.run_id = p_run_id and c.state = 'pending' order by c.id limit 1;
  end if;
  if chosen is null then
    return;
  end if;
  update public.analysis_url_checks as c set state = 'leased', lease_key = p_lease_key where c.id = chosen;
  update public.analysis_runs as run set heartbeat_at = now() where run.id = p_run_id;
  return query
  select c.id, c.url, jsonb_array_length(c.observations), c.observations -> -1 ->> 'outcome'
  from public.analysis_url_checks as c where c.id = chosen;
end;
$$;

-- Counts one HTTP request on the held check before it is sent. False when the run's request
-- budget (analysis_crawl_configs.link_request_limit) or the per-check bound is spent.
create or replace function public.begin_link_request(p_run_id uuid, p_check_id bigint, p_lease_key text)
returns boolean
language plpgsql
set search_path = ''
as $$
declare
  held public.analysis_url_checks%rowtype;
  used integer;
begin
  perform app_private.lock_crawling_run(p_run_id, array['verifying_links']);
  select * into held from public.analysis_url_checks
  where id = p_check_id and run_id = p_run_id and state = 'leased' and lease_key = p_lease_key;
  if held.id is null then
    raise exception 'The link check is not held under this key' using errcode = 'P0002';
  end if;
  select coalesce(sum(requests), 0) into used from public.analysis_url_checks where run_id = p_run_id;
  if held.requests >= 20 or used >= coalesce(
    (select link_request_limit from public.analysis_crawl_configs where run_id = p_run_id), 600) then
    return false;
  end if;
  update public.analysis_url_checks set requests = requests + 1 where id = p_check_id;
  return true;
end;
$$;

create or replace function app_private.valid_link_observation(p_observation jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select jsonb_typeof(p_observation) = 'object'
    and length(p_observation::text) <= 8192
    and p_observation ->> 'outcome' in ('reachable', 'redirected', 'broken_candidate', 'access_restricted',
      'rate_limited', 'temporarily_unreachable', 'robots_blocked', 'out_of_scope', 'budget_skipped', 'unchecked',
      'inconclusive')
    and coalesce(p_observation ->> 'method', 'head') in ('head', 'get')
    and coalesce(jsonb_typeof(p_observation -> 'status'), 'null') in ('number', 'null')
    and coalesce(jsonb_typeof(p_observation -> 'requests'), 'array') = 'array'
    and jsonb_array_length(coalesce(p_observation -> 'requests', '[]')) <= 5;
$$;
revoke all on function app_private.valid_link_observation(jsonb) from public, anon, authenticated;
grant execute on function app_private.valid_link_observation(jsonb) to service_role;

-- Records one observation of a held check, once. The outcome rules are enforced here:
-- a first 404/410 waits for confirmation; confirmed_broken needs a second 404/410 observed at or
-- after confirm_after (30 s later); any other outcome must equal the observation's outcome.
create or replace function public.record_link_check(p_run_id uuid, p_check_id bigint, p_lease_key text, p_record jsonb)
returns text
language plpgsql
set search_path = ''
as $$
declare
  held public.analysis_url_checks%rowtype;
  observation jsonb := p_record -> 'observation';
  next_state text := p_record ->> 'state';
  next_outcome text := p_record ->> 'outcome';
  seen text := p_record #>> '{observation,outcome}';
  status integer;
  observed_url text;
  done_count integer;
begin
  if jsonb_typeof(p_record) is distinct from 'object' or not app_private.valid_link_observation(observation)
    or next_state is null or next_state not in ('awaiting_confirmation', 'done')
    or coalesce(p_record ->> 'error_code', 'X') !~ '^[A-Z0-9_]{1,64}$' then
    raise exception 'Invalid link check record' using errcode = '22023';
  end if;
  perform app_private.lock_crawling_run(p_run_id, array['verifying_links']);
  select * into held from public.analysis_url_checks where id = p_check_id and run_id = p_run_id for update;
  if held.id is null then
    raise exception 'Link check not found' using errcode = 'P0002';
  end if;
  if held.state <> 'leased' or held.lease_key is distinct from p_lease_key then
    return held.state;
  end if;
  done_count := jsonb_array_length(held.observations);
  status := (observation ->> 'status')::integer;
  if next_state = 'awaiting_confirmation' then
    if done_count <> 0 or seen <> 'broken_candidate' or next_outcome is not null or coalesce(status, 0) not in (404, 410) then
      raise exception 'Only a first 404/410 observation awaits confirmation' using errcode = '22023';
    end if;
  elsif next_outcome = 'confirmed_broken' then
    if done_count <> 1 or seen <> 'broken_candidate' or coalesce(status, 0) not in (404, 410)
      or (held.observations -> 0 ->> 'outcome') is distinct from 'broken_candidate'
      or coalesce((held.observations -> 0 ->> 'status')::integer, 0) not in (404, 410)
      or held.confirm_after is null or now() < held.confirm_after then
      raise exception 'A broken link needs two 404/410 observations at least 30 s apart' using errcode = '22023';
    end if;
  elsif next_outcome is null or next_outcome is distinct from seen then
    raise exception 'The outcome must be the observation''s outcome' using errcode = '22023';
  end if;

  observed_url := observation ->> 'final_url';
  update public.analysis_url_checks
  set observations = observations || jsonb_build_array(observation || jsonb_build_object('observed_at', now())),
      state = next_state,
      outcome = next_outcome,
      error_code = p_record ->> 'error_code',
      http_status = case when status between 100 and 599 then status end,
      method = observation ->> 'method',
      final_url = case when observed_url ~ '^https?://' and length(observed_url) <= 2048 then observed_url end,
      attempts = done_count + 1,
      checked_at = now(),
      lease_key = null,
      confirm_after = case when next_state = 'awaiting_confirmation' then now() + interval '30 seconds' else confirm_after end
  where id = p_check_id;
  update public.analysis_runs set heartbeat_at = now() where id = p_run_id;
  return next_state;
end;
$$;

-- Open work and the wait until the earliest confirmation is due (database clock).
create or replace function public.link_check_status(p_run_id uuid)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'pending', count(*) filter (where state in ('pending', 'leased')),
    'awaiting', count(*) filter (where state = 'awaiting_confirmation'),
    'confirm_in_ms', (select case when min(confirm_after) is not null
                               then greatest(0, ceil(extract(epoch from (min(confirm_after) - now())) * 1000))::bigint end
                      from public.analysis_url_checks
                      where run_id = p_run_id and state = 'awaiting_confirmation'))
  from public.analysis_url_checks where run_id = p_run_id;
$$;

-- Ends every open check without (further) observation. Budget reasons are budget_skipped; the rest
-- are unchecked. Earlier observations stay as evidence.
create or replace function public.close_link_checks(p_run_id uuid, p_reason text)
returns integer
language plpgsql
set search_path = ''
as $$
declare
  closed integer;
begin
  if p_reason is null or p_reason not in
    ('TIME_LIMIT', 'STEP_LIMIT', 'REQUEST_LIMIT', 'RATE_LIMITED', 'CRAWL_DELAY_TOO_LONG', 'NOT_COMPLETED') then
    raise exception 'Unknown link check close reason' using errcode = '22023';
  end if;
  perform app_private.lock_crawling_run(p_run_id, array['verifying_links', 'aggregating']);
  update public.analysis_url_checks
  set state = 'done', lease_key = null, error_code = p_reason,
      outcome = case when p_reason in ('TIME_LIMIT', 'STEP_LIMIT', 'REQUEST_LIMIT') then 'budget_skipped' else 'unchecked' end
  where run_id = p_run_id and state <> 'done';
  get diagnostics closed = row_count;
  return closed;
end;
$$;

-- ---------------------------------------------------------------------------
-- Run end and summary
-- ---------------------------------------------------------------------------

-- As in the coordinator migration, plus: open link checks end as unchecked (RUN_ENDED).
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
  update public.analysis_url_checks
  set state = 'done', outcome = 'unchecked', error_code = 'RUN_ENDED', lease_key = null
  where run_id = new.id and state <> 'done';
  return new;
end;
$$;

-- As in the attribution migration, plus link verification counts. broken_links counts confirmed
-- broken targets (a measured count, not a finding; site findings arrive in M4.5c).
create or replace function public.write_run_summary(p_run_id uuid)
returns void
language plpgsql
set search_path = ''
as $$
declare
  run_row public.analysis_runs%rowtype;
begin
  run_row := app_private.lock_crawling_run(p_run_id, array['aggregating']);
  perform app_private.calculate_internal_inlinks(p_run_id);
  insert into public.analysis_run_summaries (run_id, project_id, organization_id, pages_fetched, pages_failed,
    pages_skipped, findings_total, pages_with_findings, findings_by_severity, findings_by_category,
    pages_by_status_class, pages_by_indexability, limitations_total, findings_by_attribution, pages_failed_by_attribution,
    broken_links, link_targets_eligible, link_targets_planned, link_check_requests, link_checks_by_outcome)
  select run_row.id, run_row.project_id, run_row.organization_id,
    (select count(*) from public.analysis_crawl_urls where run_id = p_run_id and status = 'fetched'),
    (select count(*) from public.analysis_crawl_urls where run_id = p_run_id and status = 'failed'),
    (select count(*) from public.analysis_crawl_urls where run_id = p_run_id and status = 'skipped'),
    (select count(*) from public.analysis_findings where run_id = p_run_id and attribution = 'website'),
    (select count(distinct page_id) from public.analysis_findings
      where run_id = p_run_id and page_id is not null and attribution = 'website'),
    coalesce((select jsonb_object_agg(severity, n) from (select severity, count(*) as n from public.analysis_findings
              where run_id = p_run_id and attribution = 'website' group by severity) as s), '{}'),
    coalesce((select jsonb_object_agg(category, n) from (select category, count(*) as n from public.analysis_findings
              where run_id = p_run_id and attribution = 'website' group by category) as c), '{}'),
    coalesce((select jsonb_object_agg(class, n) from (
              select case when fetch_status = 'failed' then 'failed'
                          else coalesce((http_status / 100)::text || 'xx', 'unknown') end as class, count(*) as n
              from public.analysis_pages where run_id = p_run_id group by 1) as h), '{}'),
    coalesce((select jsonb_object_agg(coalesce(indexability, 'not_collected'), n) from (
              select indexability, count(*) as n from public.analysis_pages where run_id = p_run_id group by 1) as i), '{}'),
    (select count(*) from public.analysis_findings where run_id = p_run_id and attribution <> 'website'),
    coalesce((select jsonb_object_agg(attribution, n) from (select attribution, count(*) as n from public.analysis_findings
              where run_id = p_run_id group by attribution) as a), '{}'),
    coalesce((select jsonb_object_agg(failure_attribution, n) from (
              select failure_attribution, count(*) as n from public.analysis_pages
              where run_id = p_run_id and fetch_status = 'failed' group by failure_attribution) as f), '{}'),
    (select count(*) from public.analysis_url_checks where run_id = p_run_id and outcome = 'confirmed_broken'),
    (select count(*) from app_private.link_check_targets(p_run_id)),
    (select count(*) from public.analysis_url_checks where run_id = p_run_id),
    (select coalesce(sum(requests), 0) from public.analysis_url_checks where run_id = p_run_id),
    coalesce((select jsonb_object_agg(coalesce(outcome, 'open'), n) from (select outcome, count(*) as n
              from public.analysis_url_checks where run_id = p_run_id group by outcome) as l), '{}')
  on conflict (run_id) do update set
    pages_fetched = excluded.pages_fetched, pages_failed = excluded.pages_failed, pages_skipped = excluded.pages_skipped,
    findings_total = excluded.findings_total, pages_with_findings = excluded.pages_with_findings,
    findings_by_severity = excluded.findings_by_severity, findings_by_category = excluded.findings_by_category,
    pages_by_status_class = excluded.pages_by_status_class, pages_by_indexability = excluded.pages_by_indexability,
    limitations_total = excluded.limitations_total, findings_by_attribution = excluded.findings_by_attribution,
    pages_failed_by_attribution = excluded.pages_failed_by_attribution, broken_links = excluded.broken_links,
    link_targets_eligible = excluded.link_targets_eligible, link_targets_planned = excluded.link_targets_planned,
    link_check_requests = excluded.link_check_requests, link_checks_by_outcome = excluded.link_checks_by_outcome;
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants: service role only
-- ---------------------------------------------------------------------------

revoke all on function public.plan_link_checks(uuid, integer) from public, anon, authenticated;
revoke all on function public.claim_link_check(uuid, text, boolean) from public, anon, authenticated;
revoke all on function public.begin_link_request(uuid, bigint, text) from public, anon, authenticated;
revoke all on function public.record_link_check(uuid, bigint, text, jsonb) from public, anon, authenticated;
revoke all on function public.link_check_status(uuid) from public, anon, authenticated;
revoke all on function public.close_link_checks(uuid, text) from public, anon, authenticated;
grant execute on function public.plan_link_checks(uuid, integer) to service_role;
grant execute on function public.claim_link_check(uuid, text, boolean) to service_role;
grant execute on function public.begin_link_request(uuid, bigint, text) to service_role;
grant execute on function public.record_link_check(uuid, bigint, text, jsonb) to service_role;
grant execute on function public.link_check_status(uuid) to service_role;
grant execute on function public.close_link_checks(uuid, text) to service_role;
