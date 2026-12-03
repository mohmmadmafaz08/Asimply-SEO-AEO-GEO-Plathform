-- M4.5b review follow-up: replay-safe link verification and validated evidence.
--
-- * The run's last link request time is persisted (analysis_crawl_configs.link_last_request_at).
--   begin_link_request gates every request on it, so the crawl delay holds across crashes, retries and
--   concurrent duplicates of a step; it also refuses once a 429 is recorded (a persisted stop).
-- * claim_link_check returns nothing once stopped; link_check_status reports the persisted stop, so a
--   replayed step decides from the database, never from a lost local result.
-- * record_link_check takes the observation count the caller claimed (a stale duplicate is ignored)
--   and rejects malformed or contradictory evidence: the observation's outcome must be the one its
--   requests imply (app_private.link_observation_outcome).
-- * Confirmed broken also needs the second observation recorded at least 30 s after the first and at
--   the same final URL; broken_via_redirect separates links that redirect to a broken page.

alter table public.analysis_crawl_configs add column link_last_request_at timestamptz;

alter table public.analysis_url_checks
  add column broken_via_redirect boolean,
  add constraint analysis_url_checks_via_redirect
    check ((broken_via_redirect is not null) = (coalesce(outcome, '') = 'confirmed_broken'));

alter table public.analysis_run_summaries
  add column broken_links_via_redirect integer not null default 0 check (broken_links_via_redirect >= 0);

-- ---------------------------------------------------------------------------
-- Evidence validation
-- ---------------------------------------------------------------------------

create or replace function app_private.link_evidence_status(p_value jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_value is not null and (jsonb_typeof(p_value) = 'null'
    or (jsonb_typeof(p_value) = 'number' and (p_value #>> '{}') ~ '^[1-5][0-9]{2}$'));
$$;

-- A stored URL: http(s), no credentials, no fragment, no whitespace, at most 2,048 characters.
create or replace function app_private.link_evidence_url(p_value jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_value is not null and (jsonb_typeof(p_value) = 'null' or (jsonb_typeof(p_value) = 'string'
    and (p_value #>> '{}') ~ '^https?://[^/?#\s]+' and (p_value #>> '{}') !~ '^https?://[^/?#]*@'
    and (p_value #>> '{}') !~ '[#\s]' and length(p_value #>> '{}') <= 2048));
$$;

-- The outcome an observation's evidence implies, or null when the evidence is malformed or
-- inconsistent (top-level fields must mirror the last request; earlier requests must be followed
-- redirects or a HEAD answered with a fallback status followed by a GET of the same URL).
create or replace function app_private.link_observation_outcome(p_observation jsonb)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  o jsonb := p_observation;
  reqs jsonb;
  n integer;
  last jsonb;
  refused text;
  err text;
  status integer;
  hops integer;
  followed integer;
  all_redirects integer;
  fallback constant integer[] := array[400, 401, 403, 404, 405, 410, 501];
begin
  if jsonb_typeof(o) is distinct from 'object' or length(o::text) > 16384
    or not (o ?& array['outcome', 'method', 'status', 'head_status', 'final_url', 'hops', 'error', 'refused', 'requests']) then
    return null;
  end if;
  reqs := o -> 'requests';
  if jsonb_typeof(reqs) <> 'array' or jsonb_array_length(reqs) > 5
    or not app_private.link_evidence_status(o -> 'status') or not app_private.link_evidence_status(o -> 'head_status')
    or not app_private.link_evidence_url(o -> 'final_url')
    or jsonb_typeof(o -> 'hops') <> 'number' or (o ->> 'hops') !~ '^[0-3]$'
    or jsonb_typeof(o -> 'error') not in ('null', 'string') or coalesce(o ->> 'error', 'X') !~ '^[A-Z0-9_]{1,64}$'
    or jsonb_typeof(o -> 'refused') not in ('null', 'string')
    or coalesce(o ->> 'refused', 'robots') not in ('robots', 'robots_unknown', 'scope', 'budget')
    or jsonb_typeof(o -> 'method') not in ('null', 'string') or coalesce(o ->> 'method', 'head') not in ('head', 'get') then
    return null;
  end if;
  if exists (
    select 1 from jsonb_array_elements(reqs) as r
    where jsonb_typeof(r) <> 'object' or not (r ?& array['method', 'url', 'status', 'error'])
       or coalesce(r ->> 'method', '') not in ('head', 'get') or jsonb_typeof(r -> 'url') <> 'string'
       or not app_private.link_evidence_url(r -> 'url') or not app_private.link_evidence_status(r -> 'status')
       or jsonb_typeof(r -> 'error') not in ('null', 'string') or coalesce(r ->> 'error', 'X') !~ '^[A-Z0-9_]{1,64}$'
       or (jsonb_typeof(r -> 'status') = 'null') = (jsonb_typeof(r -> 'error') = 'null')
  ) then
    return null;
  end if;
  n := jsonb_array_length(reqs);
  last := case when n > 0 then reqs -> (n - 1) end;
  refused := o ->> 'refused';
  err := o ->> 'error';
  status := (o ->> 'status')::integer;
  hops := (o ->> 'hops')::integer;

  -- Earlier requests: a followed redirect, or HEAD with a fallback status then GET of the same URL.
  -- A request with an error ends the observation; a GET is never followed by a HEAD.
  if exists (
    select 1 from jsonb_array_elements(reqs) with ordinality as cur(r, i)
    join jsonb_array_elements(reqs) with ordinality as nxt(r, i) on nxt.i = cur.i + 1
    where cur.r ->> 'error' is not null
       or (cur.r ->> 'method' = 'get' and nxt.r ->> 'method' = 'head')
       or not (((cur.r ->> 'status')::integer between 300 and 399 and (cur.r ->> 'status')::integer <> 304)
               or (cur.r ->> 'method' = 'head' and nxt.r ->> 'method' = 'get' and nxt.r ->> 'url' = cur.r ->> 'url'
                   and (cur.r ->> 'status')::integer = any (fallback)))
  ) then
    return null;
  end if;
  select count(*) filter (where i < n), count(*) into followed, all_redirects
  from jsonb_array_elements(reqs) with ordinality as item(r, i)
  where (r ->> 'status')::integer between 300 and 399 and (r ->> 'status')::integer <> 304;
  if hops not between followed and all_redirects then
    return null;
  end if;
  if n = 0 then
    if o ->> 'method' is not null or status is not null or err is not null or refused is null then
      return null;
    end if;
  elsif o ->> 'method' is distinct from last ->> 'method' or status is distinct from (last ->> 'status')::integer then
    return null;
  end if;

  if refused is not null then
    if err is not null or (n > 0 and not (
      ((last ->> 'status')::integer between 300 and 399 and (last ->> 'status')::integer <> 304)
      or (refused = 'budget' and last ->> 'method' = 'head' and (last ->> 'status')::integer = any (fallback)))) then
      return null;
    end if;
    return case refused when 'budget' then 'budget_skipped' when 'robots' then 'robots_blocked'
      when 'scope' then 'out_of_scope' else 'unchecked' end;
  end if;
  if err is not null then
    if n = 0 or (last ->> 'error' is not null and last ->> 'error' <> err)
      or (last ->> 'error' is null and not ((last ->> 'status')::integer between 300 and 399
          and err in ('REDIRECT_LOOP', 'TOO_MANY_REDIRECTS', 'INVALID_REDIRECT'))) then
      return null;
    end if;
    return case when err in ('UNSAFE_DESTINATION', 'INVALID_WEBSITE_URL') then 'out_of_scope'
      when err in ('WEBSITE_TIMEOUT', 'WEBSITE_UNREACHABLE', 'DNS_RESOLUTION_FAILED', 'RESPONSE_READ_FAILED') then 'temporarily_unreachable'
      else 'inconclusive' end;
  end if;
  if n = 0 or status is null or (status between 300 and 399 and status <> 304)
    or (o ->> 'method' = 'head' and status = any (fallback)) then
    return null;
  end if;
  return case when status between 200 and 299 then case when hops > 0 then 'redirected' else 'reachable' end
    when status in (404, 410) then 'broken_candidate'
    when status in (401, 403) then 'access_restricted'
    when status = 429 then 'rate_limited'
    when status >= 500 then 'temporarily_unreachable'
    else 'inconclusive' end;
end;
$$;

revoke all on function app_private.link_evidence_status(jsonb) from public, anon, authenticated;
revoke all on function app_private.link_evidence_url(jsonb) from public, anon, authenticated;
revoke all on function app_private.link_observation_outcome(jsonb) from public, anon, authenticated;
grant execute on function app_private.link_evidence_status(jsonb) to service_role;
grant execute on function app_private.link_evidence_url(jsonb) to service_role;
grant execute on function app_private.link_observation_outcome(jsonb) to service_role;

-- ---------------------------------------------------------------------------
-- Claim, gate, record, status
-- ---------------------------------------------------------------------------

drop function public.claim_link_check(uuid, text, boolean);
-- The check held under this key, else a confirmation that is due, else the next new target.
-- Nothing once a 429 is recorded: that stop is persisted, so a replayed step cannot continue.
create function public.claim_link_check(p_run_id uuid, p_lease_key text)
returns table (id bigint, url text, observations integer, previous text, previous_final_url text)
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
  if exists (select 1 from public.analysis_url_checks as c where c.run_id = p_run_id and c.outcome = 'rate_limited') then
    return;
  end if;
  select c.id into chosen from public.analysis_url_checks as c
  where c.run_id = p_run_id and c.state = 'leased' and c.lease_key = p_lease_key order by c.id limit 1;
  if chosen is null then
    select c.id into chosen from public.analysis_url_checks as c
    where c.run_id = p_run_id and c.state = 'awaiting_confirmation' and c.confirm_after <= now()
    order by c.confirm_after, c.id limit 1;
  end if;
  if chosen is null then
    select c.id into chosen from public.analysis_url_checks as c
    where c.run_id = p_run_id and c.state = 'pending' order by c.id limit 1;
  end if;
  if chosen is null then
    return;
  end if;
  update public.analysis_url_checks as c set state = 'leased', lease_key = p_lease_key where c.id = chosen;
  update public.analysis_runs as run set heartbeat_at = now() where run.id = p_run_id;
  return query
  select c.id, c.url, jsonb_array_length(c.observations), c.observations -> -1 ->> 'outcome',
    c.observations -> -1 ->> 'final_url'
  from public.analysis_url_checks as c where c.id = chosen;
end;
$$;

drop function public.begin_link_request(uuid, bigint, text);
-- Gates one HTTP request on the held check. The run row lock serializes all callers, and the crawl
-- delay is measured from the run's last request time on the wall clock (clock_timestamp), so a retry or
-- a concurrent duplicate waits like any other request. A request is counted only when it may be sent.
create function public.begin_link_request(p_run_id uuid, p_check_id bigint, p_lease_key text)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  held public.analysis_url_checks%rowtype;
  config public.analysis_crawl_configs%rowtype;
  used integer;
  remaining_ms numeric;
begin
  perform app_private.lock_crawling_run(p_run_id, array['verifying_links']);
  select * into held from public.analysis_url_checks
  where id = p_check_id and run_id = p_run_id and state = 'leased' and lease_key = p_lease_key;
  if held.id is null then
    raise exception 'The link check is not held under this key' using errcode = 'P0002';
  end if;
  if exists (select 1 from public.analysis_url_checks where run_id = p_run_id and outcome = 'rate_limited') then
    return jsonb_build_object('kind', 'stopped');
  end if;
  select * into config from public.analysis_crawl_configs where run_id = p_run_id;
  remaining_ms := extract(epoch from (config.link_last_request_at
    + make_interval(secs => config.crawl_delay_ms / 1000.0) - clock_timestamp())) * 1000;
  if remaining_ms > 0 then
    return jsonb_build_object('kind', 'wait', 'wait_ms', least(60000, greatest(1, ceil(remaining_ms)))::integer);
  end if;
  select coalesce(sum(requests), 0) into used from public.analysis_url_checks where run_id = p_run_id;
  if held.requests >= 20 or used >= coalesce(config.link_request_limit, 600) then
    return jsonb_build_object('kind', 'budget');
  end if;
  update public.analysis_url_checks set requests = requests + 1 where id = p_check_id;
  update public.analysis_crawl_configs set link_last_request_at = clock_timestamp() where run_id = p_run_id;
  return jsonb_build_object('kind', 'send');
end;
$$;

drop function public.record_link_check(uuid, bigint, text, jsonb);
-- Records one observation of a held check, once, after validating its evidence. Rules:
-- * a first 404/410 awaits confirmation (confirm_after = now + 30 s);
-- * confirmed_broken needs a first and a second 404/410 observation, the second recorded at least 30 s
--   after the first and at the same final URL;
-- * a second 404/410 at another final URL may only be inconclusive (DESTINATION_CHANGED);
-- * any other outcome must be the one the evidence implies, with its error code;
-- * every request in the evidence must have been counted.
create function public.record_link_check(
  p_run_id uuid, p_check_id bigint, p_lease_key text, p_expected_observations integer, p_record jsonb
)
returns text
language plpgsql
set search_path = ''
as $$
declare
  held public.analysis_url_checks%rowtype;
  observation jsonb := p_record -> 'observation';
  next_state text := p_record ->> 'state';
  next_outcome text := p_record ->> 'outcome';
  code text := p_record ->> 'error_code';
  seen text := app_private.link_observation_outcome(p_record -> 'observation');
  expected_code text;
  previous jsonb;
  status integer;
  observed_url text;
begin
  if jsonb_typeof(p_record) is distinct from 'object' or seen is null or seen is distinct from observation ->> 'outcome'
    or next_state is null or next_state not in ('awaiting_confirmation', 'done') or p_expected_observations is null then
    raise exception 'Invalid or contradictory link observation' using errcode = '22023';
  end if;
  expected_code := coalesce(observation ->> 'error',
    case observation ->> 'refused' when 'budget' then 'REQUEST_LIMIT' when 'robots_unknown' then 'ROBOTS_NOT_LOADED' end);
  perform app_private.lock_crawling_run(p_run_id, array['verifying_links']);
  select * into held from public.analysis_url_checks where id = p_check_id and run_id = p_run_id for update;
  if held.id is null then
    raise exception 'Link check not found' using errcode = 'P0002';
  end if;
  -- A stale duplicate (no longer held, or already observed meanwhile) changes nothing.
  if held.state <> 'leased' or held.lease_key is distinct from p_lease_key
    or jsonb_array_length(held.observations) <> p_expected_observations then
    return held.state;
  end if;
  previous := case when p_expected_observations = 1 then held.observations -> 0 end;
  observed_url := observation ->> 'final_url';
  -- Every request in the evidence was counted by begin_link_request (more may be counted: uncertain sends).
  if jsonb_array_length(observation -> 'requests') + coalesce(jsonb_array_length(previous -> 'requests'), 0) > held.requests then
    raise exception 'The evidence lists requests that were never counted' using errcode = '22023';
  end if;

  if next_state = 'awaiting_confirmation' then
    if previous is not null or seen <> 'broken_candidate' or next_outcome is not null or code is distinct from expected_code then
      raise exception 'Only a first 404/410 observation awaits confirmation' using errcode = '22023';
    end if;
  elsif next_outcome = 'confirmed_broken' then
    if previous is null or seen <> 'broken_candidate' or previous ->> 'outcome' is distinct from 'broken_candidate'
      or now() < (previous ->> 'observed_at')::timestamptz + interval '30 seconds'
      or held.confirm_after is null or now() < held.confirm_after
      or observed_url is distinct from previous ->> 'final_url' or code is distinct from expected_code then
      raise exception 'A broken link needs two 404/410 observations of the same destination at least 30 s apart'
        using errcode = '22023';
    end if;
  elsif next_outcome = 'inconclusive' and code = 'DESTINATION_CHANGED' then
    if previous is null or seen <> 'broken_candidate' or previous ->> 'outcome' is distinct from 'broken_candidate'
      or observed_url is not distinct from previous ->> 'final_url' then
      raise exception 'DESTINATION_CHANGED needs two 404/410 observations of different destinations' using errcode = '22023';
    end if;
  elsif next_outcome is null or next_outcome is distinct from seen or code is distinct from expected_code then
    raise exception 'The outcome and error code must be the ones the evidence implies' using errcode = '22023';
  end if;

  status := (observation ->> 'status')::integer;
  update public.analysis_url_checks
  set observations = observations || jsonb_build_array(observation || jsonb_build_object('observed_at', now())),
      state = next_state,
      outcome = next_outcome,
      error_code = code,
      http_status = status,
      method = observation ->> 'method',
      final_url = observed_url,
      attempts = p_expected_observations + 1,
      checked_at = now(),
      lease_key = null,
      broken_via_redirect = case when next_outcome = 'confirmed_broken' then (observation ->> 'hops')::integer > 0 end,
      confirm_after = case when next_state = 'awaiting_confirmation' then now() + interval '30 seconds' else confirm_after end
  where id = p_check_id;
  -- The crawl delay to the next request counts from the end of this observation.
  if held.requests > 0 then
    update public.analysis_crawl_configs set link_last_request_at = clock_timestamp() where run_id = p_run_id;
  end if;
  update public.analysis_runs set heartbeat_at = now() where id = p_run_id;
  return next_state;
end;
$$;

-- Open work, the wait until the earliest confirmation is due, and the persisted stop (if any).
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
                      where run_id = p_run_id and state = 'awaiting_confirmation'),
    'stop', case
      when bool_or(outcome = 'rate_limited') then 'RATE_LIMITED'
      when count(*) filter (where state <> 'done') > 0 and coalesce(sum(requests), 0) >= coalesce(
        (select link_request_limit from public.analysis_crawl_configs where run_id = p_run_id), 600) then 'REQUEST_LIMIT'
    end)
  from public.analysis_url_checks where run_id = p_run_id;
$$;

-- ---------------------------------------------------------------------------
-- Summary: broken links reached through a redirect are counted apart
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
  perform app_private.calculate_internal_inlinks(p_run_id);
  insert into public.analysis_run_summaries (run_id, project_id, organization_id, pages_fetched, pages_failed,
    pages_skipped, findings_total, pages_with_findings, findings_by_severity, findings_by_category,
    pages_by_status_class, pages_by_indexability, limitations_total, findings_by_attribution, pages_failed_by_attribution,
    broken_links, broken_links_via_redirect, link_targets_eligible, link_targets_planned, link_check_requests,
    link_checks_by_outcome)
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
    (select count(*) from public.analysis_url_checks where run_id = p_run_id and outcome = 'confirmed_broken' and broken_via_redirect),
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
    broken_links_via_redirect = excluded.broken_links_via_redirect,
    link_targets_eligible = excluded.link_targets_eligible, link_targets_planned = excluded.link_targets_planned,
    link_check_requests = excluded.link_check_requests, link_checks_by_outcome = excluded.link_checks_by_outcome;
end;
$$;

revoke all on function public.claim_link_check(uuid, text) from public, anon, authenticated;
revoke all on function public.begin_link_request(uuid, bigint, text) from public, anon, authenticated;
revoke all on function public.record_link_check(uuid, bigint, text, integer, jsonb) from public, anon, authenticated;
grant execute on function public.claim_link_check(uuid, text) to service_role;
grant execute on function public.begin_link_request(uuid, bigint, text) to service_role;
grant execute on function public.record_link_check(uuid, bigint, text, integer, jsonb) to service_role;
