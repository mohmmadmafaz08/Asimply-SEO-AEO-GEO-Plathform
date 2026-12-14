-- M7 (part 1): continuous search monitoring. Monitoring settings and the last evaluation per project, performance
-- events (alerts) with an append-only history, monitored pages, keyword topic groups and target pages, and scheduled
-- Search Console synchronization. Design: docs/architecture/m7-search-monitoring.md.
--
-- Security model (ADR 0005, as M5):
-- * Every table carries project_id and organization_id with a composite foreign key to projects, RLS enabled and forced.
-- * Members read through security-invoker RPCs (next migration) and column allowlists. Raw page URLs and raw evidence
--   are service-only; members read *_display columns.
-- * Settings, events and their history are written only by service-role functions (the search-console Edge Function
--   and the Inngest worker). Monitored pages, keyword topic groups and keyword target pages are written by editors
--   under RLS, like saved keywords.

-- ---------------------------------------------------------------------------
-- Threshold overrides (bounded; an absent key uses the engine default)
-- ---------------------------------------------------------------------------

create function seo_internal.valid_monitoring_thresholds(p_thresholds jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select jsonb_typeof(p_thresholds) = 'object'
    and not exists (select 1 from jsonb_object_keys(p_thresholds) as key
                    where key not in ('site_min_clicks', 'site_min_impressions', 'change_ratio', 'subject_min_clicks',
                                      'subject_min_impressions', 'position_change'))
    and seo_internal.threshold_ok(p_thresholds, 'site_min_clicks', 5, 100000, true)
    and seo_internal.threshold_ok(p_thresholds, 'site_min_impressions', 50, 1000000, true)
    and seo_internal.threshold_ok(p_thresholds, 'change_ratio', 0.1, 0.9, false)
    and seo_internal.threshold_ok(p_thresholds, 'subject_min_clicks', 3, 100000, true)
    and seo_internal.threshold_ok(p_thresholds, 'subject_min_impressions', 20, 1000000, true)
    and seo_internal.threshold_ok(p_thresholds, 'position_change', 0.5, 20, false);
$$;
revoke all on function seo_internal.valid_monitoring_thresholds(jsonb) from public, anon, authenticated;
grant execute on function seo_internal.valid_monitoring_thresholds(jsonb) to service_role;

-- ---------------------------------------------------------------------------
-- Settings and the last evaluation
-- ---------------------------------------------------------------------------

-- No row: monitoring enabled, daily. updated_by is the Clerk user id (not readable by members).
create table public.seo_monitoring_settings (
  project_id uuid primary key,
  organization_id uuid not null,
  enabled boolean not null default true,
  frequency text not null default 'daily' check (frequency in ('daily', 'every_3_days', 'weekly')),
  thresholds jsonb not null default '{}' check (seo_internal.valid_monitoring_thresholds(thresholds)),
  updated_by text not null check (length(btrim(updated_by)) between 1 and 200),
  updated_at timestamptz not null default now(),
  foreign key (project_id, organization_id) references public.projects (id, organization_id) on delete cascade
);

-- The latest evaluation of the detection rules (one row per project, replaced each time).
create table public.seo_monitoring_state (
  project_id uuid primary key,
  organization_id uuid not null,
  rule_version text not null check (rule_version ~ '^monitor-v[0-9]{1,3}$'),
  evaluated_at timestamptz not null default now(),
  outcome text not null check (outcome in ('evaluated', 'insufficient_history', 'incomplete_data', 'no_data')),
  detail text check (detail is null or length(detail) <= 400),
  data_through date,
  current_start date,
  current_end date,
  baseline_start date,
  baseline_end date,
  subjects_evaluated integer not null default 0 check (subjects_evaluated >= 0),
  events_opened integer not null default 0 check (events_opened >= 0),
  events_updated integer not null default 0 check (events_updated >= 0),
  events_cleared integer not null default 0 check (events_cleared >= 0),
  thresholds jsonb not null default '{}' check (jsonb_typeof(thresholds) = 'object'),
  foreign key (project_id, organization_id) references public.projects (id, organization_id) on delete cascade
);

-- ---------------------------------------------------------------------------
-- Performance events (alerts)
-- ---------------------------------------------------------------------------

-- One row per detected event. fingerprint = sha256(rule version major | scope | subject | metric | direction), so the
-- same ongoing change updates one row (occurrences, latest values) instead of creating another alert. condition:
-- active while the rule still fires on complete data; cleared when a later evaluation on complete data no longer finds
-- it (a new alert is created only if it happens again after that). status is the team's workflow and changes only by
-- a person (or task creation: new -> investigating).
create table public.seo_performance_events (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null,
  organization_id uuid not null,
  fingerprint bytea not null check (length(fingerprint) = 32),
  rule_version text not null check (rule_version ~ '^monitor-v[0-9]{1,3}$'),
  scope text not null check (scope in ('site', 'page', 'query')),
  metric text not null check (metric in ('clicks', 'impressions', 'ctr', 'position')),
  direction text not null check (direction in ('decline', 'improvement')),
  subject_key bytea check (subject_key is null or length(subject_key) = 32),
  subject_query text check (subject_query is null or length(subject_query) between 1 and 500),
  subject_page text check (subject_page is null or (subject_page ~ '^https?://' and length(subject_page) <= 2048)),
  subject_page_display text generated always as (audit_internal.mask_url(subject_page)) stored,
  monitored boolean not null default false,
  severity text not null check (severity in ('high', 'medium', 'low')),
  severity_basis text not null check (length(severity_basis) between 1 and 400),
  status text not null default 'new' check (status in ('new', 'investigating', 'resolved', 'ignored')),
  condition text not null default 'active' check (condition in ('active', 'cleared')),
  persistence text not null check (persistence in ('this_week', 'sustained_28_days')),
  current_start date not null,
  current_end date not null,
  baseline_start date not null,
  baseline_end date not null,
  previous_value numeric not null,
  current_value numeric not null,
  absolute_change numeric not null,
  relative_change numeric,
  days_consistent integer not null check (days_consistent between 0 and 7),
  data_as_of date not null,
  evidence jsonb not null default '{}' check (jsonb_typeof(evidence) = 'object'),
  evidence_display jsonb generated always as (audit_internal.mask_jsonb(evidence, 0)) stored,
  occurrences integer not null default 1 check (occurrences >= 1),
  first_detected_at timestamptz not null default now(),
  last_detected_at timestamptz not null default now(),
  cleared_at timestamptz,
  status_changed_at timestamptz not null default now(),
  foreign key (project_id, organization_id) references public.projects (id, organization_id) on delete cascade,
  constraint seo_performance_events_cleared check ((condition = 'cleared') = (cleared_at is not null)),
  constraint seo_performance_events_subject check (
    (scope = 'site' and subject_key is null and subject_query is null and subject_page is null)
    or (scope = 'query' and subject_key is not null and subject_query is not null and subject_page is null)
    or (scope = 'page' and subject_key is not null and subject_query is null and subject_page is not null)),
  constraint seo_performance_events_periods check (baseline_end < current_start and current_start <= current_end
    and baseline_start <= baseline_end and current_end - current_start = baseline_end - baseline_start
    and data_as_of >= current_end)
);
create unique index seo_performance_events_active on public.seo_performance_events (project_id, fingerprint) where condition = 'active';
create index seo_performance_events_list_idx on public.seo_performance_events (project_id, status, last_detected_at desc);

-- Append-only history of every event: detection, clearing, status changes and task links (service_role inserts only).
create table public.seo_performance_event_history (
  id bigint generated always as identity primary key,
  event_id uuid not null references public.seo_performance_events (id) on delete cascade,
  project_id uuid not null,
  organization_id uuid not null,
  kind text not null check (kind in ('detected', 'cleared', 'redetected', 'status', 'task_created')),
  from_status text check (from_status is null or from_status in ('new', 'investigating', 'resolved', 'ignored')),
  to_status text check (to_status is null or to_status in ('new', 'investigating', 'resolved', 'ignored')),
  actor text not null check (length(btrim(actor)) between 1 and 200),
  -- Members see who acted only as Asimply, themselves (hash of their own subject) or another team member.
  actor_is_asimply boolean generated always as (actor = 'asimply') stored,
  actor_hash bytea not null default '\x'::bytea,
  note text check (note is null or length(note) <= 500),
  task_id uuid,
  created_at timestamptz not null default now(),
  foreign key (project_id, organization_id) references public.projects (id, organization_id) on delete cascade
);
create index seo_performance_event_history_event_idx on public.seo_performance_event_history (event_id, id);

-- actor_hash = sha256 of the actor (set on insert; the history is append-only).
create function seo_internal.history_actor_hash()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.actor_hash := sha256(convert_to(new.actor, 'UTF8'));
  return new;
end;
$$;
revoke all on function seo_internal.history_actor_hash() from public, anon, authenticated, service_role;
create trigger history_actor_hash before insert on public.seo_performance_event_history
  for each row execute function seo_internal.history_actor_hash();

-- ---------------------------------------------------------------------------
-- Monitored pages, keyword groups and target pages
-- ---------------------------------------------------------------------------

-- Pages the team monitors (page key = sha256 of the crawler-normalized URL, as gsc_dimension_daily.page_key_hash and
-- analysis_pages.url_key_hash). The page itself is shown from collected data; a key never stores a URL.
create table public.seo_monitored_pages (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null,
  organization_id uuid not null,
  page_key bytea not null check (length(page_key) = 32),
  created_by text not null default (auth.jwt() ->> 'sub') check (length(btrim(created_by)) > 0),
  created_at timestamptz not null default now(),
  foreign key (project_id, organization_id) references public.projects (id, organization_id) on delete cascade,
  unique (project_id, page_key)
);

-- Topic group (free text, trimmed) and target landing page key of a saved keyword.
alter table public.seo_saved_keywords
  add column topic_group text check (topic_group is null or (length(topic_group) between 1 and 60
    and topic_group = btrim(regexp_replace(topic_group, '\s+', ' ', 'g')) and topic_group !~ '[[:cntrl:]<>]')),
  add column target_page_key bytea check (target_page_key is null or length(target_page_key) = 32);

-- Scheduled synchronizations are created by the monitoring scheduler.
alter table public.gsc_sync_runs drop constraint gsc_sync_runs_trigger_check;
alter table public.gsc_sync_runs add constraint gsc_sync_runs_trigger_check check (trigger in ('initial', 'manual', 'scheduled'));
create index gsc_sync_runs_org_created_idx on public.gsc_sync_runs (organization_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Row Level Security and privileges
-- ---------------------------------------------------------------------------

alter table public.seo_monitoring_settings enable row level security;
alter table public.seo_monitoring_settings force row level security;
alter table public.seo_monitoring_state enable row level security;
alter table public.seo_monitoring_state force row level security;
alter table public.seo_performance_events enable row level security;
alter table public.seo_performance_events force row level security;
alter table public.seo_performance_event_history enable row level security;
alter table public.seo_performance_event_history force row level security;
alter table public.seo_monitored_pages enable row level security;
alter table public.seo_monitored_pages force row level security;

create policy "members read monitoring settings" on public.seo_monitoring_settings for select to authenticated
  using (seo_internal.is_member(organization_id));
create policy "members read monitoring state" on public.seo_monitoring_state for select to authenticated
  using (seo_internal.is_member(organization_id));
create policy "members read performance events" on public.seo_performance_events for select to authenticated
  using (seo_internal.is_member(organization_id));
create policy "members read performance event history" on public.seo_performance_event_history for select to authenticated
  using (seo_internal.is_member(organization_id));
create policy "members read monitored pages" on public.seo_monitored_pages for select to authenticated
  using (seo_internal.is_member(organization_id));
create policy "editors monitor pages" on public.seo_monitored_pages for insert to authenticated
  with check (seo_internal.is_editor(organization_id) and created_by = (select auth.jwt() ->> 'sub'));
create policy "editors stop monitoring pages" on public.seo_monitored_pages for delete to authenticated
  using (seo_internal.is_editor(organization_id));

-- At most 50 monitored pages per project (checked for every writer).
create function seo_internal.monitored_pages_limit()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (select count(*) from public.seo_monitored_pages where project_id = new.project_id) >= 50 then
    raise exception 'at most 50 monitored pages per project' using errcode = 'ML001';
  end if;
  return new;
end;
$$;
revoke all on function seo_internal.monitored_pages_limit() from public, anon, authenticated, service_role;
create trigger monitored_pages_limit before insert on public.seo_monitored_pages
  for each row execute function seo_internal.monitored_pages_limit();

revoke all on table public.seo_monitoring_settings, public.seo_monitoring_state, public.seo_performance_events,
  public.seo_performance_event_history, public.seo_monitored_pages from public, anon, authenticated;
revoke all on sequence public.seo_performance_event_history_id_seq from public, anon, authenticated;
revoke update, delete, truncate on table public.seo_performance_event_history from service_role;

-- Not: updated_by.
grant select (project_id, organization_id, enabled, frequency, thresholds, updated_at) on public.seo_monitoring_settings to authenticated;
grant select (project_id, organization_id, rule_version, evaluated_at, outcome, detail, data_through, current_start, current_end,
  baseline_start, baseline_end, subjects_evaluated, events_opened, events_updated, events_cleared, thresholds)
  on public.seo_monitoring_state to authenticated;
-- Not: subject_page (raw URL), evidence (raw).
grant select (id, project_id, organization_id, fingerprint, rule_version, scope, metric, direction, subject_key, subject_query,
  subject_page_display, monitored, severity, severity_basis, status, condition, persistence, current_start, current_end,
  baseline_start, baseline_end, previous_value, current_value, absolute_change, relative_change, days_consistent, data_as_of,
  evidence_display, occurrences, first_detected_at, last_detected_at, cleared_at, status_changed_at)
  on public.seo_performance_events to authenticated;
-- Not: actor (a Clerk user id; the read RPC returns who acted as "Asimply", "you" or "a team member").
grant select (id, event_id, project_id, organization_id, kind, from_status, to_status, actor_is_asimply, actor_hash, note, task_id,
  created_at)
  on public.seo_performance_event_history to authenticated;
grant select (id, project_id, organization_id, page_key, created_by, created_at) on public.seo_monitored_pages to authenticated;
grant insert (project_id, organization_id, page_key) on public.seo_monitored_pages to authenticated;
grant delete on public.seo_monitored_pages to authenticated;
grant select (topic_group, target_page_key) on public.seo_saved_keywords to authenticated;
grant update (topic_group, target_page_key) on public.seo_saved_keywords to authenticated;

-- ---------------------------------------------------------------------------
-- Writers (service_role only: the search-console Edge Function and the Inngest worker)
-- ---------------------------------------------------------------------------

-- The role of a Clerk user in an organization, or null.
create function seo_internal.actor_role(p_organization_id uuid, p_actor text)
returns text
language sql
stable
set search_path = ''
as $$
  select role from public.organization_members where organization_id = p_organization_id and user_id = p_actor;
$$;
revoke all on function seo_internal.actor_role(uuid, text) from public, anon, authenticated;
grant execute on function seo_internal.actor_role(uuid, text) to service_role;

-- Saves monitoring settings (owner, admin or editor, re-checked here). MS001: not allowed; 22023: invalid input.
create function public.seo_save_monitoring(p_project_id uuid, p_enabled boolean, p_frequency text, p_thresholds jsonb, p_actor text)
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
  if coalesce(seo_internal.actor_role(org, p_actor), '') not in ('owner', 'admin', 'editor') then
    raise exception 'an owner, admin or editor role is required' using errcode = 'MS001';
  end if;
  if p_enabled is null or p_frequency is null or p_frequency not in ('daily', 'every_3_days', 'weekly')
     or p_thresholds is null or not seo_internal.valid_monitoring_thresholds(p_thresholds) then
    raise exception 'invalid monitoring settings' using errcode = '22023';
  end if;
  insert into public.seo_monitoring_settings (project_id, organization_id, enabled, frequency, thresholds, updated_by)
  values (p_project_id, org, p_enabled, p_frequency, p_thresholds, p_actor)
  on conflict (project_id) do update set enabled = excluded.enabled, frequency = excluded.frequency,
    thresholds = excluded.thresholds, updated_by = excluded.updated_by, updated_at = now();
  return jsonb_build_object('enabled', p_enabled, 'frequency', p_frequency, 'thresholds', p_thresholds);
end;
$$;

-- The interval between scheduled synchronizations, slightly under the nominal period so a daily schedule does not
-- drift by the scheduler's own tick.
create function seo_internal.schedule_interval(p_frequency text)
returns interval
language sql
immutable
set search_path = ''
as $$
  select case p_frequency when 'weekly' then interval '166 hours' when 'every_3_days' then interval '70 hours'
    else interval '22 hours' end;
$$;
revoke all on function seo_internal.schedule_interval(text) from public, anon;
grant execute on function seo_internal.schedule_interval(text) to authenticated, service_role;

-- Projects due for a scheduled synchronization, oldest first: an active connection with a property, monitoring
-- enabled, a verified and unarchived project, no active run, no run of any kind that succeeded within the interval and
-- no scheduled run created within it (a failing schedule waits a full interval), the per-project limit (12 runs in 24 h)
-- not reached, and fewer than 10 scheduled runs in the organization in 24 hours.
create function public.seo_monitoring_due(p_limit integer)
returns table (project_id uuid, organization_id uuid)
language sql
stable
set search_path = ''
as $$
  select c.project_id, c.organization_id
  from public.gsc_connections as c
  join public.projects as p on p.id = c.project_id
  left join public.seo_monitoring_settings as s on s.project_id = c.project_id
  where c.status = 'active' and c.property_url is not null
    and coalesce(s.enabled, true)
    and p.verification_status = 'verified' and not p.archived
    and not exists (select 1 from public.gsc_sync_runs as r where r.project_id = c.project_id and r.status in ('queued', 'running'))
    and not exists (select 1 from public.gsc_sync_runs as r where r.project_id = c.project_id and r.status = 'succeeded'
                    and r.created_at > now() - seo_internal.schedule_interval(coalesce(s.frequency, 'daily')))
    and not exists (select 1 from public.gsc_sync_runs as r where r.project_id = c.project_id and r.trigger = 'scheduled'
                    and r.created_at > now() - seo_internal.schedule_interval(coalesce(s.frequency, 'daily')))
    and (select count(*) from public.gsc_sync_runs as r where r.project_id = c.project_id and r.created_at > now() - interval '24 hours') < 12
    and (select count(*) from public.gsc_sync_runs as r where r.organization_id = c.organization_id and r.trigger = 'scheduled'
         and r.created_at > now() - interval '24 hours') < 10
  order by c.last_sync_at nulls first, c.project_id
  limit greatest(1, least(coalesce(p_limit, 20), 50));
$$;

-- Stores one evaluation atomically. p_payload:
--   state: {rule_version, outcome, detail, data_through, current_start, current_end, baseline_start, baseline_end,
--           subjects_evaluated, thresholds}
--   detected: [{fingerprint (hex), scope, metric, direction, subject_key (hex), subject_query, subject_page, monitored,
--               severity, severity_basis, persistence, current_start, current_end, baseline_start, baseline_end,
--               previous_value, current_value, absolute_change, relative_change, days_consistent, data_as_of, evidence}]
--   evaluated: [fingerprint hex] for every (subject, metric, direction) checked on complete data
-- An active event with the same fingerprint is updated (never duplicated); an active event that was evaluated on
-- complete data and not detected is cleared. Events not evaluated (incomplete data) are left as they are.
create function public.seo_store_monitoring(p_project_id uuid, p_payload jsonb)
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
  evaluated bytea[] := coalesce((select array_agg(decode(value, 'hex')) from jsonb_array_elements_text(coalesce(p_payload -> 'evaluated', '[]')) as value), '{}');
  detected bytea[] := coalesce((select array_agg(decode(d ->> 'fingerprint', 'hex')) from jsonb_array_elements(coalesce(p_payload -> 'detected', '[]')) as d), '{}');
begin
  select organization_id into org from public.projects where id = p_project_id;
  if org is null then
    raise exception 'project not found' using errcode = 'P0002';
  end if;
  -- One evaluation at a time per project.
  perform pg_advisory_xact_lock(hashtextextended('seo_monitoring:' || p_project_id::text, 0));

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
    current_start, current_end, baseline_start, baseline_end, subjects_evaluated, events_opened, events_updated, events_cleared, thresholds)
  values (p_project_id, org, state ->> 'rule_version', now(), state ->> 'outcome', left(state ->> 'detail', 400),
    (state ->> 'data_through')::date, (state ->> 'current_start')::date, (state ->> 'current_end')::date,
    (state ->> 'baseline_start')::date, (state ->> 'baseline_end')::date, coalesce((state ->> 'subjects_evaluated')::integer, 0),
    opened, updated, cleared, coalesce(state -> 'thresholds', '{}'))
  on conflict (project_id) do update set rule_version = excluded.rule_version, evaluated_at = excluded.evaluated_at,
    outcome = excluded.outcome, detail = excluded.detail, data_through = excluded.data_through, current_start = excluded.current_start,
    current_end = excluded.current_end, baseline_start = excluded.baseline_start, baseline_end = excluded.baseline_end,
    subjects_evaluated = excluded.subjects_evaluated, events_opened = excluded.events_opened, events_updated = excluded.events_updated,
    events_cleared = excluded.events_cleared, thresholds = excluded.thresholds;
  return jsonb_build_object('opened', opened, 'updated', updated, 'cleared', cleared);
end;
$$;

-- A person changes an event's status (owner, admin or editor, re-checked here). Records the change in the history.
-- MS001: not allowed; P0002: no such event in the project; 22023: invalid status.
create function public.seo_event_set_status(p_project_id uuid, p_event_id uuid, p_status text, p_actor text, p_note text)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  event public.seo_performance_events%rowtype;
begin
  if p_status is null or p_status not in ('new', 'investigating', 'resolved', 'ignored') then
    raise exception 'invalid status' using errcode = '22023';
  end if;
  select * into event from public.seo_performance_events where id = p_event_id and project_id = p_project_id for update;
  if event.id is null then
    raise exception 'event not found' using errcode = 'P0002';
  end if;
  if coalesce(seo_internal.actor_role(event.organization_id, p_actor), '') not in ('owner', 'admin', 'editor') then
    raise exception 'an owner, admin or editor role is required' using errcode = 'MS001';
  end if;
  if event.status = p_status then
    return jsonb_build_object('status', p_status, 'changed', false);
  end if;
  update public.seo_performance_events set status = p_status, status_changed_at = now() where id = event.id;
  insert into public.seo_performance_event_history (event_id, project_id, organization_id, kind, from_status, to_status, actor, note)
  values (event.id, p_project_id, event.organization_id, 'status', event.status, p_status, p_actor, nullif(left(btrim(coalesce(p_note, '')), 500), ''));
  return jsonb_build_object('status', p_status, 'changed', true);
end;
$$;

-- Records that a task was created for an event; a new event moves to investigating.
create function public.seo_event_task_created(p_project_id uuid, p_event_id uuid, p_task_id uuid, p_actor text)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  event public.seo_performance_events%rowtype;
begin
  select * into event from public.seo_performance_events where id = p_event_id and project_id = p_project_id for update;
  if event.id is null then
    raise exception 'event not found' using errcode = 'P0002';
  end if;
  if exists (select 1 from public.seo_performance_event_history where event_id = event.id and kind = 'task_created' and task_id = p_task_id) then
    return jsonb_build_object('status', event.status, 'recorded', false);
  end if;
  insert into public.seo_performance_event_history (event_id, project_id, organization_id, kind, actor, task_id)
  values (event.id, p_project_id, event.organization_id, 'task_created', p_actor, p_task_id);
  if event.status = 'new' then
    update public.seo_performance_events set status = 'investigating', status_changed_at = now() where id = event.id;
    insert into public.seo_performance_event_history (event_id, project_id, organization_id, kind, from_status, to_status, actor, note)
    values (event.id, p_project_id, event.organization_id, 'status', 'new', 'investigating', p_actor, 'A task was created.');
  end if;
  return jsonb_build_object('status', case when event.status = 'new' then 'investigating' else event.status end, 'recorded', true);
end;
$$;

revoke all on function public.seo_save_monitoring(uuid, boolean, text, jsonb, text), public.seo_monitoring_due(integer),
  public.seo_store_monitoring(uuid, jsonb), public.seo_event_set_status(uuid, uuid, text, text, text),
  public.seo_event_task_created(uuid, uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.seo_save_monitoring(uuid, boolean, text, jsonb, text), public.seo_monitoring_due(integer),
  public.seo_store_monitoring(uuid, jsonb), public.seo_event_set_status(uuid, uuid, text, text, text),
  public.seo_event_task_created(uuid, uuid, uuid, text) to service_role;

-- ---------------------------------------------------------------------------
-- Action Plan: tasks created from a performance event (manual tasks; nothing is written to a website)
-- ---------------------------------------------------------------------------

alter table public.seo_tasks drop constraint seo_tasks_source_check;
alter table public.seo_tasks add constraint seo_tasks_source_check
  check (source in ('ai_plan', 'recommendation', 'suggestion', 'manual', 'audit_finding', 'performance_event'));
drop index public.seo_tasks_open_source;
create unique index seo_tasks_open_source on public.seo_tasks (project_id, source, source_ref)
  where source_ref is not null and source in ('recommendation', 'suggestion', 'ai_plan', 'audit_finding', 'performance_event')
    and status not in ('rejected');

-- AI explanations of one performance event (kind 'event', subject = the event id).
alter table public.ai_generations drop constraint ai_generations_kind_check;
alter table public.ai_generations add constraint ai_generations_kind_check
  check (kind in ('summary', 'copilot', 'optimize', 'strategy', 'plan', 'event'));
