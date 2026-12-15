-- M9 (part 2): Competitor Intelligence functions. Writers and service reads are service_role only and re-check the
-- actor's role; the member reads at the end are security invoker under RLS and return masked values only.
--
-- Error codes: MS001 role, CP001 competitor limit, CP002 duplicate, CP003 own website, CP004 project not verified,
-- CP005 no competitor, CP006 too soon, CP007 daily limit, CP008 analysis no longer active, RC001 task exists.

-- The project's organization after a role check; P0002 when the project does not exist.
create function seo_internal.competitor_editor(p_project_id uuid, p_actor text)
returns uuid
language plpgsql
stable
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
  return org;
end;
$$;

-- ---------------------------------------------------------------------------
-- Competitor management
-- ---------------------------------------------------------------------------

-- Adds a competitor. The caller has parsed the address (a public domain, not the project's own); the own-domain rule,
-- the limit and uniqueness are enforced again here under a project lock.
create function public.competitor_add(p_project_id uuid, p_competitor jsonb, p_actor text)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  org uuid := seo_internal.competitor_editor(p_project_id, p_actor);
  own text;
  wanted text := p_competitor ->> 'domain';
  new_id uuid;
begin
  select regexp_replace(lower(domain), '^www\.', '') into own from public.projects where id = p_project_id for update;
  if wanted = own or right(wanted, length(own) + 1) = '.' || own or right(own, length(wanted) + 1) = '.' || wanted then
    raise exception 'this is the project''s own website' using errcode = 'CP003';
  end if;
  if exists (select 1 from public.competitors where project_id = p_project_id and domain = wanted) then
    raise exception 'the competitor is already listed' using errcode = 'CP002';
  end if;
  if (select count(*) from public.competitors where project_id = p_project_id) >= 5 then
    raise exception 'at most five competitors per project' using errcode = 'CP001';
  end if;
  insert into public.competitors (project_id, organization_id, domain, host, name, source, relevance, note, created_by, updated_by)
  values (p_project_id, org, wanted, p_competitor ->> 'host', nullif(btrim(coalesce(p_competitor ->> 'name', '')), ''), p_competitor ->> 'source',
    coalesce(p_competitor ->> 'relevance', 'unknown'), nullif(btrim(coalesce(p_competitor ->> 'note', '')), ''), p_actor, p_actor)
  returning id into new_id;
  return jsonb_build_object('id', new_id);
end;
$$;

-- Name, relevance and note only: another domain is another competitor.
create function public.competitor_update(p_project_id uuid, p_id uuid, p_changes jsonb, p_actor text)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  org uuid := seo_internal.competitor_editor(p_project_id, p_actor);
begin
  update public.competitors set
    name = case when p_changes ? 'name' then nullif(btrim(coalesce(p_changes ->> 'name', '')), '') else name end,
    relevance = coalesce(p_changes ->> 'relevance', relevance),
    note = case when p_changes ? 'note' then nullif(btrim(coalesce(p_changes ->> 'note', '')), '') else note end,
    updated_by = p_actor, updated_at = now()
  where id = p_id and project_id = p_project_id and organization_id = org;
  if not found then
    raise exception 'competitor not found' using errcode = 'P0002';
  end if;
  return jsonb_build_object('id', p_id);
end;
$$;

-- Removes the competitor with its snapshots and changes. Tasks already created stay in the Action Plan.
create function public.competitor_remove(p_project_id uuid, p_id uuid, p_actor text)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  org uuid := seo_internal.competitor_editor(p_project_id, p_actor);
begin
  delete from public.competitors where id = p_id and project_id = p_project_id and organization_id = org;
  if not found then
    raise exception 'competitor not found' using errcode = 'P0002';
  end if;
  return jsonb_build_object('id', p_id);
end;
$$;

create function public.competitor_settings_save(p_project_id uuid, p_frequency text, p_actor text)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  org uuid := seo_internal.competitor_editor(p_project_id, p_actor);
begin
  insert into public.competitor_settings (project_id, organization_id, frequency, updated_by) values (p_project_id, org, p_frequency, p_actor)
  on conflict (project_id) do update set frequency = excluded.frequency, updated_by = excluded.updated_by, updated_at = now();
  return jsonb_build_object('frequency', p_frequency);
end;
$$;

-- ---------------------------------------------------------------------------
-- Analysis runs
-- ---------------------------------------------------------------------------

-- Creates a run: a verified, unarchived project with a competitor; one active run per project; one minute between runs;
-- 6 runs per project and 20 per organization in 24 hours (scheduled and manual together). The project row lock makes
-- simultaneous requests wait, so the limits cannot be raced; the organization count is serialized by an advisory lock.
create function public.competitor_run_create(p_project_id uuid, p_trigger text, p_refresh boolean, p_actor text)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  project record;
  active uuid;
  new_id uuid;
begin
  select id, organization_id, verification_status, archived into project from public.projects where id = p_project_id for update;
  if project.id is null then
    raise exception 'project not found' using errcode = 'P0002';
  end if;
  if p_trigger = 'manual' then
    perform seo_internal.competitor_editor(p_project_id, p_actor);
  end if;
  if project.verification_status <> 'verified' or project.archived then
    raise exception 'the project is not verified' using errcode = 'CP004';
  end if;
  if not exists (select 1 from public.competitors where project_id = p_project_id) then
    raise exception 'no competitor to analyse' using errcode = 'CP005';
  end if;
  select id into active from public.competitor_runs where project_id = p_project_id and status in ('queued', 'running');
  if active is not null then
    return jsonb_build_object('id', active, 'created', false);
  end if;
  perform pg_advisory_xact_lock(hashtextextended('competitor_runs:' || project.organization_id::text, 0));
  if exists (select 1 from public.competitor_runs where project_id = p_project_id and created_at > now() - interval '60 seconds') then
    raise exception 'an analysis was started moments ago' using errcode = 'CP006';
  end if;
  if (select count(*) from public.competitor_runs where project_id = p_project_id and created_at > now() - interval '24 hours') >= 6
    or (select count(*) from public.competitor_runs where organization_id = project.organization_id and created_at > now() - interval '24 hours') >= 20 then
    raise exception 'the daily analysis limit is used up' using errcode = 'CP007';
  end if;
  insert into public.competitor_runs (project_id, organization_id, trigger, refresh, requested_by)
  values (p_project_id, project.organization_id, p_trigger, coalesce(p_refresh, false), case when p_trigger = 'manual' then p_actor end)
  returning id into new_id;
  return jsonb_build_object('id', new_id, 'created', true);
end;
$$;

-- Starts (or, on a retried step, re-reads) a run: the sites to read and which of them have a readable snapshot younger
-- than 12 hours, which is reused unless a refresh was asked for. Null when the run already ended.
create function public.competitor_run_start(p_run_id uuid)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  run public.competitor_runs%rowtype;
  project record;
  sites jsonb;
begin
  select * into run from public.competitor_runs where id = p_run_id for update;
  if run.id is null or run.status not in ('queued', 'running') then
    return null;
  end if;
  select normalized_url, domain, verification_status, archived into project from public.projects where id = run.project_id;
  if project.verification_status <> 'verified' or project.archived then
    raise exception 'the project is not verified' using errcode = 'CP004';
  end if;
  select jsonb_agg(jsonb_build_object('competitor_id', s.id, 'domain', s.domain, 'url', s.url, 'reuse', not run.refresh and exists (
      select 1 from public.competitor_snapshots as old where old.project_id = run.project_id and old.competitor_id is not distinct from s.id
        and old.usable and old.run_id <> run.id and old.crawled_at > now() - interval '12 hours')) order by s.position, s.domain)
  into sites
  from (select null::uuid as id, project.domain as domain, project.normalized_url as url, 0 as position
        union all select c.id, c.domain, 'https://' || c.host || '/', 1 from public.competitors as c where c.project_id = run.project_id) as s;
  update public.competitor_runs set status = 'running', started_at = coalesce(started_at, now()), sites_total = jsonb_array_length(sites) where id = run.id;
  return jsonb_build_object('run_id', run.id, 'project_id', run.project_id, 'own_domain', project.domain, 'sites', sites,
    'offerings', coalesce((select to_jsonb(b.products_services) from public.business_contexts as b where b.project_id = run.project_id), '[]'));
end;
$$;

-- The latest readable snapshot before this run: what the new one is compared with.
create function public.competitor_previous_snapshot(p_run_id uuid, p_competitor_id uuid)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select s.snapshot from public.competitor_runs as run
  join public.competitor_snapshots as s on s.project_id = run.project_id and s.competitor_id = p_competitor_id and s.usable and s.run_id <> run.id
  where run.id = p_run_id order by s.crawled_at desc limit 1;
$$;

-- Stores one site of a running analysis with the changes found. Repeating it (a retried job) changes nothing. A job
-- whose run ended meanwhile stores nothing (CP008); a competitor removed meanwhile is skipped. The last 12 are kept.
create function public.competitor_snapshot_store(p_run_id uuid, p_competitor_id uuid, p_snapshot jsonb, p_comparison jsonb, p_changes jsonb)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  run public.competitor_runs%rowtype;
  expected text;
  previous_at timestamptz;
  pages integer := (select count(*) from jsonb_array_elements(p_snapshot -> 'pages') as page where page ->> 'outcome' = 'ok');
  new_id uuid;
begin
  select * into run from public.competitor_runs where id = p_run_id for update;
  if run.id is null or run.status <> 'running' then
    raise exception 'the analysis is no longer active' using errcode = 'CP008';
  end if;
  if p_competitor_id is not null then
    select domain into expected from public.competitors where id = p_competitor_id and project_id = run.project_id for share;
    if expected is null then
      return jsonb_build_object('stored', false, 'usable', false);
    end if;
    if expected <> p_snapshot ->> 'domain' then
      raise exception 'the snapshot belongs to another website' using errcode = '22023';
    end if;
  end if;
  select crawled_at into previous_at from public.competitor_snapshots where project_id = run.project_id
    and competitor_id is not distinct from p_competitor_id and usable and run_id <> run.id order by crawled_at desc limit 1;
  insert into public.competitor_snapshots (project_id, organization_id, competitor_id, run_id, domain, crawler_version, stop_reason, usable, pages_read,
    snapshot, comparison, crawled_at)
  values (run.project_id, run.organization_id, p_competitor_id, run.id, p_snapshot ->> 'domain', p_snapshot ->> 'crawler_version',
    p_snapshot ->> 'stop_reason', pages > 0, pages, p_snapshot, coalesce(p_comparison, '{}'), (p_snapshot ->> 'finished_at')::timestamptz)
  on conflict (run_id, competitor_id) do nothing
  returning id into new_id;
  if new_id is null then
    return jsonb_build_object('stored', false, 'usable', pages > 0);
  end if;
  if p_competitor_id is not null and previous_at is not null and pages > 0 then
    insert into public.competitor_changes (project_id, organization_id, competitor_id, run_id, fingerprint, kind, change, observed_from, observed_to)
    select run.project_id, run.organization_id, p_competitor_id, run.id, item ->> 'fingerprint', item ->> 'kind',
      jsonb_build_object('page_url', item -> 'page_url', 'before', item -> 'before', 'after', item -> 'after', 'summary', item -> 'summary'),
      least(previous_at, (p_snapshot ->> 'finished_at')::timestamptz), (p_snapshot ->> 'finished_at')::timestamptz
    from jsonb_array_elements(coalesce(p_changes, '[]')) as item limit 60
    on conflict (run_id, competitor_id, fingerprint) do nothing;
  end if;
  delete from public.competitor_snapshots where id in (
    select id from public.competitor_snapshots where project_id = run.project_id and competitor_id is not distinct from p_competitor_id
    order by crawled_at desc, created_at desc offset 12);
  return jsonb_build_object('stored', true, 'usable', pages > 0);
end;
$$;

-- Ends a running analysis from what was stored; p_error marks it failed. Ending an ended run changes nothing.
create function public.competitor_run_finish(p_run_id uuid, p_reused integer, p_error text)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  run public.competitor_runs%rowtype;
  readable integer;
  rivals integer;
  failed integer;
  final text;
begin
  select * into run from public.competitor_runs where id = p_run_id for update;
  if run.id is null or run.status not in ('queued', 'running') then
    return jsonb_build_object('status', run.status);
  end if;
  select count(*) filter (where usable), count(*) filter (where usable and competitor_id is not null), count(*) filter (where not usable)
  into readable, rivals, failed from public.competitor_snapshots where run_id = run.id;
  failed := greatest(failed, run.sites_total - readable - coalesce(p_reused, 0));
  final := case when p_error is not null or (readable = 0 and coalesce(p_reused, 0) = 0) then 'failed' when failed > 0 then 'partial' else 'succeeded' end;
  update public.competitor_runs set status = final, sites_read = readable, sites_reused = coalesce(p_reused, 0), sites_failed = least(6, failed),
    error_code = case when p_error ~ '^[A-Z_]{1,60}$' then p_error when p_error is not null then 'ANALYSIS_FAILED' when final = 'failed' then 'NO_PAGES_READ' end,
    finished_at = now() where id = run.id;
  return jsonb_build_object('status', final);
end;
$$;

-- Runs that never ended (a lost worker): failed after the given minutes, so the project can start again.
create function public.competitor_fail_stale_runs(p_minutes integer)
returns integer
language sql
set search_path = ''
as $$
  with ended as (
    update public.competitor_runs set status = 'failed', error_code = 'STALE', finished_at = now()
    where status in ('queued', 'running') and created_at < now() - make_interval(mins => greatest(15, coalesce(p_minutes, 45))) returning 1)
  select count(*)::integer from ended;
$$;

-- Projects whose scheduled refresh is due: turned on, verified, with a competitor and no run within the interval.
create function public.competitor_due(p_limit integer)
returns table (project_id uuid)
language sql
stable
set search_path = ''
as $$
  select s.project_id from public.competitor_settings as s join public.projects as p on p.id = s.project_id
  where s.frequency <> 'off' and p.verification_status = 'verified' and not p.archived
    and exists (select 1 from public.competitors as c where c.project_id = s.project_id)
    and not exists (select 1 from public.competitor_runs as r where r.project_id = s.project_id and (r.status in ('queued', 'running')
      or r.created_at > now() - case s.frequency when 'weekly' then interval '7 days' else interval '30 days' end))
  order by s.project_id limit greatest(1, least(coalesce(p_limit, 10), 20));
$$;

-- ---------------------------------------------------------------------------
-- Comparison inputs and storage
-- ---------------------------------------------------------------------------

create function public.competitor_inputs(p_project_id uuid)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'project', jsonb_build_object('domain', p.domain, 'name', p.name, 'verified', p.verification_status = 'verified'),
    'business', (select jsonb_build_object('industry', b.industry, 'productsServices', to_jsonb(b.products_services), 'targetLocations', to_jsonb(b.target_locations),
      'targetAudience', b.target_audience) from public.business_contexts as b where b.project_id = p.id),
    'own', (select jsonb_build_object('snapshot', s.snapshot, 'crawledAt', s.crawled_at) from public.competitor_snapshots as s
      where s.project_id = p.id and s.competitor_id is null and s.usable order by s.crawled_at desc limit 1),
    'competitors', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'domain', c.domain, 'name', c.name, 'relevance', c.relevance,
        'snapshot', good.snapshot, 'crawledAt', good.crawled_at, 'lastFailed', last.usable is false) order by c.created_at, c.domain)
      from public.competitors as c
      left join lateral (select s.snapshot, s.crawled_at from public.competitor_snapshots as s where s.project_id = p.id and s.competitor_id = c.id and s.usable
        order by s.crawled_at desc limit 1) as good on true
      left join lateral (select s.usable from public.competitor_snapshots as s where s.project_id = p.id and s.competitor_id = c.id
        order by s.crawled_at desc limit 1) as last on true
      where c.project_id = p.id), '[]'),
    'queries', coalesce((select jsonb_agg(q.query) from (
      select max(d.key_display) as query from public.gsc_dimension_daily as d
      where d.project_id = p.id and d.search_type = 'web' and d.dimension = 'query'
        and d.date > (select max(t.date) from public.gsc_daily_totals as t where t.project_id = p.id and t.search_type = 'web') - 28
      group by d.key_hash having sum(d.impressions) > 0 order by sum(d.impressions) desc limit 1000) as q), '[]'),
    'savedKeywords', coalesce((select jsonb_agg(k.keyword order by k.keyword) from public.seo_saved_keywords as k where k.project_id = p.id), '[]'),
    'lastRunId', (select r.id from public.competitor_runs as r where r.project_id = p.id and r.status in ('succeeded', 'partial', 'running')
      order by r.created_at desc limit 1))
  from public.projects as p where p.id = p_project_id;
$$;

-- Stores a comparison unless a newer one exists (generation). Opportunities keep the team's decision under their key;
-- undecided ones that are no longer found are removed, decided ones are kept and marked.
create function public.competitor_report_store(p_project_id uuid, p_generation bigint, p_run_id uuid, p_report jsonb, p_opportunities jsonb)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  org uuid;
begin
  select organization_id into org from public.projects where id = p_project_id for update;
  if org is null then
    raise exception 'project not found' using errcode = 'P0002';
  end if;
  if exists (select 1 from public.competitor_reports where project_id = p_project_id and generation >= p_generation) then
    return jsonb_build_object('stored', false);
  end if;
  insert into public.competitor_reports (project_id, organization_id, run_id, engine_version, generation, result, generated_at)
  values (p_project_id, org, p_run_id, p_report ->> 'engine_version', p_generation, p_report, now())
  on conflict (project_id) do update set run_id = excluded.run_id, engine_version = excluded.engine_version, generation = excluded.generation,
    result = excluded.result, generated_at = excluded.generated_at;
  insert into public.competitor_opportunities (project_id, organization_id, item_key, engine_version, position, item)
  select p_project_id, org, o.value ->> 'key', p_report ->> 'engine_version', (o.ordinality - 1)::integer, o.value
  from jsonb_array_elements(coalesce(p_opportunities, '[]')) with ordinality as o(value, ordinality) where o.ordinality <= 40
  on conflict (project_id, item_key) do update set engine_version = excluded.engine_version, position = excluded.position, item = excluded.item,
    detected = true, last_detected_at = now();
  delete from public.competitor_opportunities where project_id = p_project_id and status = 'open' and action_override is null and note is null
    and not exists (select 1 from jsonb_array_elements(coalesce(p_opportunities, '[]')) as o where o ->> 'key' = item_key);
  update public.competitor_opportunities set detected = false where project_id = p_project_id and detected
    and not exists (select 1 from jsonb_array_elements(coalesce(p_opportunities, '[]')) as o where o ->> 'key' = item_key);
  return jsonb_build_object('stored', true);
end;
$$;

-- ---------------------------------------------------------------------------
-- Decisions
-- ---------------------------------------------------------------------------

create function public.competitor_opportunity_save(p_project_id uuid, p_key text, p_status text, p_action text, p_note text, p_actor text)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  org uuid := seo_internal.competitor_editor(p_project_id, p_actor);
  current_status text;
begin
  if p_status is null or p_status not in ('open', 'dismissed') then
    raise exception 'invalid status' using errcode = '22023';
  end if;
  select status into current_status from public.competitor_opportunities where project_id = p_project_id and organization_id = org and item_key = p_key for update;
  if current_status is null then
    raise exception 'opportunity not found' using errcode = 'P0002';
  end if;
  if current_status = 'task_created' then
    raise exception 'a task exists for this opportunity' using errcode = 'RC001';
  end if;
  update public.competitor_opportunities set status = p_status, action_override = nullif(left(btrim(coalesce(p_action, '')), 2000), ''),
    note = nullif(left(btrim(coalesce(p_note, '')), 500), ''), decided_by = p_actor, decided_at = now()
  where project_id = p_project_id and item_key = p_key;
  return jsonb_build_object('status', p_status);
end;
$$;

create function public.competitor_opportunity_task_created(p_project_id uuid, p_key text, p_task_id uuid, p_actor text)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  org uuid := seo_internal.competitor_editor(p_project_id, p_actor);
begin
  if not exists (select 1 from public.seo_tasks where id = p_task_id and project_id = p_project_id) then
    raise exception 'task not found' using errcode = 'P0002';
  end if;
  update public.competitor_opportunities set status = 'task_created', task_id = p_task_id, decided_by = p_actor, decided_at = now()
  where project_id = p_project_id and organization_id = org and item_key = p_key;
  if not found then
    raise exception 'opportunity not found' using errcode = 'P0002';
  end if;
  return jsonb_build_object('status', 'task_created', 'task_id', p_task_id);
end;
$$;

-- Marks changes reviewed (or new again); null ids means every new change of the project.
create function public.competitor_changes_review(p_project_id uuid, p_ids uuid[], p_reviewed boolean, p_actor text)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  org uuid := seo_internal.competitor_editor(p_project_id, p_actor);
  touched integer;
begin
  update public.competitor_changes set status = case when p_reviewed then 'reviewed' else 'new' end,
    reviewed_by = case when p_reviewed then p_actor end, reviewed_at = case when p_reviewed then now() end
  where project_id = p_project_id and organization_id = org and (p_ids is null or id = any (p_ids))
    and status = case when p_reviewed then 'new' else 'reviewed' end;
  get diagnostics touched = row_count;
  return jsonb_build_object('updated', touched);
end;
$$;

-- What the Competitive Strategist may read: the masked comparison, the open opportunities and recent changes.
create function public.competitor_ai_evidence(p_project_id uuid)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object('generated_at', r.generated_at, 'engine_version', r.engine_version,
    'sites', r.result_display -> 'sites', 'own_coverage', r.result_display -> 'own_coverage', 'topics', r.result_display -> 'topics',
    'positioning', r.result_display -> 'positioning', 'limitations', r.result_display -> 'limitations',
    'opportunities', coalesce((select jsonb_agg(o.item_display || jsonb_build_object('status', o.status) order by o.position)
      from public.competitor_opportunities as o where o.project_id = p_project_id and o.detected and o.status <> 'dismissed'), '[]'),
    'changes', coalesce((select jsonb_agg(x.change_display || jsonb_build_object('kind', x.kind, 'domain', x.domain, 'observed_from', x.observed_from, 'observed_to', x.observed_to))
      from (select ch.change_display, ch.kind, c.domain, ch.observed_from, ch.observed_to from public.competitor_changes as ch join public.competitors as c on c.id = ch.competitor_id
        where ch.project_id = p_project_id order by ch.observed_to desc, ch.id limit 10) as x), '[]'))
  from public.competitor_reports as r where r.project_id = p_project_id;
$$;

-- ---------------------------------------------------------------------------
-- Member reads (security invoker, RLS)
-- ---------------------------------------------------------------------------

create function public.competitor_overview(p_project_id uuid)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
begin
  if not seo_internal.project_ok(p_project_id) then
    return jsonb_build_object('status', 'not_found');
  end if;
  return jsonb_build_object('status', 'ok',
    'competitors', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'domain', c.domain, 'name', c.name, 'source', c.source, 'relevance', c.relevance,
        'note', c.note, 'created_at', c.created_at, 'analyses', coalesce(s.analyses, 0), 'last', s.last,
        'new_changes', (select count(*) from public.competitor_changes as ch where ch.competitor_id = c.id and ch.status = 'new')) order by c.created_at, c.domain)
      from public.competitors as c
      left join lateral (select count(*) as analyses, (array_agg(jsonb_build_object('crawled_at', x.crawled_at, 'usable', x.usable, 'pages_read', x.pages_read,
          'stop_reason', x.stop_reason) order by x.crawled_at desc))[1] as last
        from public.competitor_snapshots as x where x.competitor_id = c.id) as s on true
      where c.project_id = p_project_id), '[]'),
    'suggested', coalesce((select to_jsonb(b.competitor_urls) from public.business_contexts as b where b.project_id = p_project_id), '[]'),
    'has_business_context', exists (select 1 from public.business_contexts as b where b.project_id = p_project_id),
    'frequency', coalesce((select s.frequency from public.competitor_settings as s where s.project_id = p_project_id), 'off'),
    'runs', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'trigger', r.trigger, 'status', r.status, 'sites_total', r.sites_total, 'sites_read', r.sites_read,
        'sites_reused', r.sites_reused, 'sites_failed', r.sites_failed, 'error_code', r.error_code, 'created_at', r.created_at, 'finished_at', r.finished_at) order by r.created_at desc)
      from (select x.id, x.trigger, x.status, x.sites_total, x.sites_read, x.sites_reused, x.sites_failed, x.error_code, x.created_at, x.finished_at
        from public.competitor_runs as x where x.project_id = p_project_id order by x.created_at desc limit 12) as r), '[]'),
    'report', (select jsonb_build_object('generated_at', r.generated_at, 'engine_version', r.engine_version) from public.competitor_reports as r where r.project_id = p_project_id),
    'new_changes', (select count(*) from public.competitor_changes as ch where ch.project_id = p_project_id and ch.status = 'new'),
    'opportunities', (select jsonb_build_object('open', count(*) filter (where o.status = 'open' and o.detected), 'high', count(*) filter (where o.status = 'open' and o.detected
        and o.item_display ->> 'priority' = 'high'), 'task_created', count(*) filter (where o.status = 'task_created')) from public.competitor_opportunities as o where o.project_id = p_project_id));
end;
$$;

create function public.competitor_report(p_project_id uuid)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
begin
  if not seo_internal.project_ok(p_project_id) then
    return jsonb_build_object('status', 'not_found');
  end if;
  return jsonb_build_object('status', 'ok',
    'report', (select r.result_display from public.competitor_reports as r where r.project_id = p_project_id),
    'opportunities', coalesce((select jsonb_agg(o.item_display || jsonb_build_object('status', o.status, 'detected', o.detected, 'action_override', o.action_override, 'note', o.note,
        'task_id', o.task_id, 'first_detected_at', o.first_detected_at, 'last_detected_at', o.last_detected_at) order by o.detected desc, o.position, o.item_key)
      from public.competitor_opportunities as o where o.project_id = p_project_id), '[]'));
end;
$$;

-- One competitor: its analyses (counts) and the pages of the latest readable one.
create function public.competitor_site(p_project_id uuid, p_competitor_id uuid)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
begin
  if not seo_internal.project_ok(p_project_id)
    or not exists (select 1 from public.competitors as c where c.id = p_competitor_id and c.project_id = p_project_id) then
    return jsonb_build_object('status', 'not_found');
  end if;
  return jsonb_build_object('status', 'ok',
    'history', coalesce((select jsonb_agg(jsonb_build_object('run_id', s.run_id, 'crawled_at', s.crawled_at, 'usable', s.usable, 'pages_read', s.pages_read, 'stop_reason', s.stop_reason,
        'comparison', s.comparison) order by s.crawled_at desc) from public.competitor_snapshots as s where s.project_id = p_project_id and s.competitor_id = p_competitor_id), '[]'),
    'latest', (select jsonb_build_object('crawled_at', s.crawled_at, 'stop_reason', s.stop_reason, 'robots', s.snapshot_display -> 'robots',
        'sitemap', (s.snapshot_display -> 'sitemap') - 'listed', 'pages', s.snapshot_display -> 'pages')
      from public.competitor_snapshots as s where s.project_id = p_project_id and s.competitor_id = p_competitor_id order by s.usable desc, s.crawled_at desc limit 1));
end;
$$;

create function public.competitor_change_list(p_project_id uuid, p_competitor_id uuid default null, p_status text default null)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
begin
  if not seo_internal.project_ok(p_project_id) then
    return jsonb_build_object('status', 'not_found');
  end if;
  return jsonb_build_object('status', 'ok',
    'total', (select count(*) from public.competitor_changes as ch where ch.project_id = p_project_id
      and (p_competitor_id is null or ch.competitor_id = p_competitor_id) and (p_status is null or ch.status = p_status)),
    'changes', coalesce((select jsonb_agg(x.change_display || jsonb_build_object('id', x.id, 'competitor_id', x.competitor_id, 'domain', x.domain, 'kind', x.kind, 'status', x.status,
        'observed_from', x.observed_from, 'observed_to', x.observed_to) order by x.observed_to desc, x.id)
      from (select ch.id, ch.competitor_id, c.domain, ch.kind, ch.status, ch.change_display, ch.observed_from, ch.observed_to
        from public.competitor_changes as ch join public.competitors as c on c.id = ch.competitor_id
        where ch.project_id = p_project_id and (p_competitor_id is null or ch.competitor_id = p_competitor_id) and (p_status is null or ch.status = p_status)
        order by ch.observed_to desc, ch.id limit 200) as x), '[]'));
end;
$$;

-- Competitor changes observed around a period: context for a performance alert or an update assessment (M7, M8). Only
-- the time overlaps; no cause is stated. analyses: how many readings exist in the period, so an empty list is not read
-- as "nothing changed".
create function public.competitor_context(p_project_id uuid, p_start date, p_end date)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
begin
  if not seo_internal.project_ok(p_project_id) then
    return jsonb_build_object('status', 'not_found');
  end if;
  return jsonb_build_object('status', 'ok',
    'competitors', (select count(*) from public.competitors as c where c.project_id = p_project_id),
    'analyses', (select count(*) from public.competitor_runs as r where r.project_id = p_project_id and r.status in ('succeeded', 'partial') and r.finished_at::date between p_start and p_end),
    'changes', coalesce((select jsonb_agg(x.change_display || jsonb_build_object('id', x.id, 'domain', x.domain, 'relevance', x.relevance, 'kind', x.kind,
        'observed_from', x.observed_from, 'observed_to', x.observed_to) order by x.observed_to desc, x.id)
      from (select ch.id, c.domain, c.relevance, ch.kind, ch.change_display, ch.observed_from, ch.observed_to
        from public.competitor_changes as ch join public.competitors as c on c.id = ch.competitor_id
        where ch.project_id = p_project_id and ch.observed_to::date >= p_start and ch.observed_from::date <= p_end order by ch.observed_to desc, ch.id limit 12) as x), '[]'));
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

do $$
declare
  fn regprocedure;
begin
  for fn in select p.oid::regprocedure from pg_proc as p join pg_namespace as n on n.oid = p.pronamespace
    where n.nspname in ('public', 'seo_internal') and p.proname like 'competitor\_%' loop
    execute format('revoke all on function %s from public, anon, authenticated', fn);
    execute format('grant execute on function %s to service_role', fn);
  end loop;
end;
$$;
grant execute on function public.competitor_overview(uuid), public.competitor_report(uuid), public.competitor_site(uuid, uuid),
  public.competitor_change_list(uuid, uuid, text), public.competitor_context(uuid, date, date) to authenticated;
