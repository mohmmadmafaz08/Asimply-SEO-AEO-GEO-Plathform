-- M7 (part 3): concurrency guards for monitoring.
--  1. Stale evaluations. An evaluation takes a generation (seo_monitoring_begin) before it loads its inputs.
--     seo_store_monitoring refuses, inside its project lock, a result whose generation is older than the stored one or
--     whose data ends before the stored data: an older evaluation that finishes last changes nothing.
--  2. Manual evaluations. seo_monitoring_reserve claims the per-project interval atomically (one statement), returns a
--     token, and seo_monitoring_release lets a failed evaluation give it back. A reservation left by a crash expires.
--  3. Scheduled runs. seo_create_sync_run enforces 10 scheduled runs per organization in 24 hours where runs are
--     created, serialized per organization (SL002), not only in the seo_monitoring_due filter.

-- ---------------------------------------------------------------------------
-- 1. Evaluation generations
-- ---------------------------------------------------------------------------

create sequence seo_internal.monitoring_generation;
revoke all on sequence seo_internal.monitoring_generation from public, anon, authenticated;
grant usage on sequence seo_internal.monitoring_generation to service_role;

-- The generation of the stored evaluation (null for evaluations stored before this migration: treated as 0).
-- Not granted to members.
alter table public.seo_monitoring_state add column generation bigint check (generation is null or generation > 0);

-- Starts an evaluation: a generation that is later than that of every evaluation started before it.
create function public.seo_monitoring_begin(p_project_id uuid)
returns bigint
language sql
volatile
set search_path = ''
as $$
  select nextval('seo_internal.monitoring_generation');
$$;

-- Stores one evaluation atomically (payload as in 20261222090000, plus generation). Refused as stale, with no change,
-- when an evaluation that started later was already stored, or when the stored evaluation covers later data.
create or replace function public.seo_store_monitoring(p_project_id uuid, p_payload jsonb)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  org uuid;
  item jsonb;
  existing public.seo_performance_events%rowtype;
  new_id uuid;
  opened integer := 0;
  updated integer := 0;
  cleared integer := 0;
  state jsonb := p_payload -> 'state';
  run_generation bigint := case when jsonb_typeof(p_payload -> 'generation') = 'number' then (p_payload ->> 'generation')::bigint end;
  stored public.seo_monitoring_state%rowtype;
  evaluated bytea[] := coalesce((select array_agg(decode(value, 'hex')) from jsonb_array_elements_text(coalesce(p_payload -> 'evaluated', '[]')) as value), '{}');
  detected bytea[] := coalesce((select array_agg(decode(d ->> 'fingerprint', 'hex')) from jsonb_array_elements(coalesce(p_payload -> 'detected', '[]')) as d), '{}');
begin
  select organization_id into org from public.projects where id = p_project_id;
  if org is null then
    raise exception 'project not found' using errcode = 'P0002';
  end if;
  if run_generation is null or run_generation <= 0 then
    raise exception 'an evaluation generation is required' using errcode = '22023';
  end if;
  -- One evaluation at a time per project; the stale check below runs under this lock.
  perform pg_advisory_xact_lock(hashtextextended('seo_monitoring:' || p_project_id::text, 0));

  select * into stored from public.seo_monitoring_state where project_id = p_project_id;
  if found and (coalesce(stored.generation, 0) > run_generation
                or (stored.data_through is not null and (state ->> 'data_through')::date < stored.data_through)) then
    return jsonb_build_object('opened', 0, 'updated', 0, 'cleared', 0, 'stale', true);
  end if;

  for item in select value from jsonb_array_elements(coalesce(p_payload -> 'detected', '[]')) loop
    select * into existing from public.seo_performance_events
    where project_id = p_project_id and fingerprint = decode(item ->> 'fingerprint', 'hex') and condition = 'active' for update;
    if existing.id is not null then
      update public.seo_performance_events set severity = item ->> 'severity', severity_basis = item ->> 'severity_basis',
        persistence = item ->> 'persistence', current_start = (item ->> 'current_start')::date, current_end = (item ->> 'current_end')::date,
        baseline_start = (item ->> 'baseline_start')::date, baseline_end = (item ->> 'baseline_end')::date,
        previous_value = (item ->> 'previous_value')::numeric, current_value = (item ->> 'current_value')::numeric,
        absolute_change = (item ->> 'absolute_change')::numeric, relative_change = (item ->> 'relative_change')::numeric,
        days_consistent = (item ->> 'days_consistent')::integer, data_as_of = (item ->> 'data_as_of')::date,
        evidence = coalesce(item -> 'evidence', '{}'), monitored = coalesce((item ->> 'monitored')::boolean, false),
        rule_version = item ->> 'rule_version',
        occurrences = occurrences + case when existing.data_as_of < (item ->> 'data_as_of')::date then 1 else 0 end,
        last_detected_at = now()
      where id = existing.id;
      updated := updated + 1;
    else
      insert into public.seo_performance_events (project_id, organization_id, fingerprint, rule_version, scope, metric, direction,
        subject_key, subject_query, subject_page, monitored, severity, severity_basis, persistence, current_start, current_end,
        baseline_start, baseline_end, previous_value, current_value, absolute_change, relative_change, days_consistent, data_as_of, evidence)
      values (p_project_id, org, decode(item ->> 'fingerprint', 'hex'), item ->> 'rule_version', item ->> 'scope', item ->> 'metric',
        item ->> 'direction', case when item ->> 'subject_key' is not null then decode(item ->> 'subject_key', 'hex') end,
        item ->> 'subject_query', item ->> 'subject_page', coalesce((item ->> 'monitored')::boolean, false), item ->> 'severity',
        item ->> 'severity_basis', item ->> 'persistence', (item ->> 'current_start')::date, (item ->> 'current_end')::date,
        (item ->> 'baseline_start')::date, (item ->> 'baseline_end')::date, (item ->> 'previous_value')::numeric,
        (item ->> 'current_value')::numeric, (item ->> 'absolute_change')::numeric, (item ->> 'relative_change')::numeric,
        (item ->> 'days_consistent')::integer, (item ->> 'data_as_of')::date, coalesce(item -> 'evidence', '{}'))
      returning id into new_id;
      insert into public.seo_performance_event_history (event_id, project_id, organization_id, kind, to_status, actor)
      values (new_id, p_project_id, org, 'detected', 'new', 'asimply');
      opened := opened + 1;
    end if;
  end loop;

  with gone as (
    update public.seo_performance_events set condition = 'cleared', cleared_at = now()
    where project_id = p_project_id and condition = 'active' and fingerprint = any (evaluated) and not (fingerprint = any (detected))
    returning id
  ), logged as (
    insert into public.seo_performance_event_history (event_id, project_id, organization_id, kind, actor, note)
    select id, p_project_id, org, 'cleared', 'asimply', 'The rule no longer fires on complete data.' from gone
    returning 1
  )
  select count(*) into cleared from logged;

  insert into public.seo_monitoring_state (project_id, organization_id, rule_version, evaluated_at, outcome, detail, data_through,
    current_start, current_end, baseline_start, baseline_end, subjects_evaluated, events_opened, events_updated, events_cleared, thresholds,
    generation)
  values (p_project_id, org, state ->> 'rule_version', now(), state ->> 'outcome', left(state ->> 'detail', 400),
    (state ->> 'data_through')::date, (state ->> 'current_start')::date, (state ->> 'current_end')::date,
    (state ->> 'baseline_start')::date, (state ->> 'baseline_end')::date, coalesce((state ->> 'subjects_evaluated')::integer, 0),
    opened, updated, cleared, coalesce(state -> 'thresholds', '{}'), run_generation)
  on conflict (project_id) do update set rule_version = excluded.rule_version, evaluated_at = excluded.evaluated_at,
    outcome = excluded.outcome, detail = excluded.detail, data_through = excluded.data_through, current_start = excluded.current_start,
    current_end = excluded.current_end, baseline_start = excluded.baseline_start, baseline_end = excluded.baseline_end,
    subjects_evaluated = excluded.subjects_evaluated, events_opened = excluded.events_opened, events_updated = excluded.events_updated,
    events_cleared = excluded.events_cleared, thresholds = excluded.thresholds, generation = excluded.generation;
  return jsonb_build_object('opened', opened, 'updated', updated, 'cleared', cleared);
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. Manual evaluation reservations (service_role only)
-- ---------------------------------------------------------------------------

-- One row per project: the latest manual evaluation that claimed the interval, and its token.
create table public.seo_monitoring_reservations (
  project_id uuid primary key,
  organization_id uuid not null,
  token uuid not null,
  reserved_at timestamptz not null default now(),
  foreign key (project_id, organization_id) references public.projects (id, organization_id) on delete cascade
);
alter table public.seo_monitoring_reservations enable row level security;
revoke all on table public.seo_monitoring_reservations from public, anon, authenticated;

-- Claims a manual evaluation: refused while any evaluation (manual or after a synchronization) is younger than the
-- interval, or while another reservation is. The claim is one insert-or-update, so of simultaneous requests exactly one
-- receives a token. Interval clamped to 60..3600 seconds.
create function public.seo_monitoring_reserve(p_project_id uuid, p_interval_seconds integer)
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
  if exists (select 1 from public.seo_monitoring_state where project_id = p_project_id and evaluated_at > now() - span) then
    return jsonb_build_object('reserved', false);
  end if;
  insert into public.seo_monitoring_reservations as r (project_id, organization_id, token, reserved_at)
  values (p_project_id, org, gen_random_uuid(), now())
  on conflict (project_id) do update set token = excluded.token, reserved_at = excluded.reserved_at
    where r.reserved_at <= now() - span
  returning token into claimed;
  return jsonb_build_object('reserved', claimed is not null, 'token', claimed);
end;
$$;

-- Gives a reservation back after a failed evaluation; only the token's own reservation.
create function public.seo_monitoring_release(p_project_id uuid, p_token uuid)
returns jsonb
language plpgsql
set search_path = ''
as $$
begin
  delete from public.seo_monitoring_reservations where project_id = p_project_id and token = p_token;
  return jsonb_build_object('released', found);
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. Scheduled runs: the organization limit at the creation boundary
-- ---------------------------------------------------------------------------

-- Creates a synchronization run, or returns the project's active one. Limits: an active connection with a property,
-- at most 12 runs per project in 24 hours (SL001), and at most 10 scheduled runs per organization in 24 hours (SL002,
-- counted under a per-organization lock). Role checks happen in the Edge Function before this call.
create or replace function public.seo_create_sync_run(p_project_id uuid, p_actor text, p_trigger text)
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
  if p_trigger = 'scheduled' then
    perform pg_advisory_xact_lock(hashtextextended('seo_scheduled_runs:' || connection_row.organization_id::text, 0));
    if (select count(*) from public.gsc_sync_runs where organization_id = connection_row.organization_id and trigger = 'scheduled'
        and created_at > now() - interval '24 hours') >= 10 then
      raise exception 'Scheduled synchronization limit reached (10 per organization in 24 hours)' using errcode = 'SL002';
    end if;
  end if;
  insert into public.gsc_sync_runs (project_id, organization_id, connection_id, trigger, requested_by)
  values (p_project_id, connection_row.organization_id, connection_row.id, p_trigger, p_actor)
  returning id into created;
  return jsonb_build_object('run_id', created, 'created', true);
end;
$$;

revoke all on function public.seo_monitoring_begin(uuid), public.seo_monitoring_reserve(uuid, integer),
  public.seo_monitoring_release(uuid, uuid) from public, anon, authenticated;
grant execute on function public.seo_monitoring_begin(uuid), public.seo_monitoring_reserve(uuid, integer),
  public.seo_monitoring_release(uuid, uuid) to service_role;
