-- M5 AI Intelligence, functions (service_role only). docs/architecture/m5-ai-intelligence.md.
--
-- Limits are enforced here, atomically: a per-organization advisory lock serializes reservations, so concurrent
-- requests and retries cannot exceed the daily limits. Every attempt sent to a provider counts.

-- ---------------------------------------------------------------------------
-- Usage and reservations
-- ---------------------------------------------------------------------------

create function ai_internal.limits(p_organization_id uuid, out project_limit integer, out org_limit integer)
language sql
stable
set search_path = ''
as $$
  select coalesce((select max_requests_per_project_day from public.ai_usage_limits where organization_id = p_organization_id), 10),
         coalesce((select max_requests_per_org_day from public.ai_usage_limits where organization_id = p_organization_id), 20);
$$;

create function ai_internal.used(p_organization_id uuid, p_project_id uuid, out used_project integer, out used_org integer)
language sql
stable
set search_path = ''
as $$
  select coalesce(sum(attempts) filter (where project_id = p_project_id), 0)::integer, coalesce(sum(attempts), 0)::integer
  from public.ai_generations where organization_id = p_organization_id and created_at > now() - interval '24 hours';
$$;

create function ai_internal.lock_organization(p_organization_id uuid)
returns void
language sql
set search_path = ''
as $$
  select pg_advisory_xact_lock(hashtextextended('ai-usage:' || p_organization_id::text, 0));
$$;

create function public.ai_usage(p_project_id uuid)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  org uuid;
  lim record;
  use record;
begin
  select organization_id into org from public.projects where id = p_project_id;
  if org is null then
    raise exception 'project not found' using errcode = 'P0002';
  end if;
  select * into lim from ai_internal.limits(org);
  select * into use from ai_internal.used(org, p_project_id);
  return jsonb_build_object('used_project', use.used_project, 'project_limit', lim.project_limit, 'used_org', use.used_org,
    'org_limit', lim.org_limit);
end;
$$;

-- Serves a cached result, reports a request in flight, or reserves one provider attempt (AI001 project limit,
-- AI002 organization limit). A pending reservation older than 3 minutes is abandoned (failed) so it cannot block.
create function public.ai_reserve_generation(p_project_id uuid, p_kind text, p_subject_key text, p_input_hash bytea,
  p_evidence_digest bytea, p_evidence_as_of timestamptz, p_prompt_version text, p_provider text, p_model text, p_actor text)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  org uuid;
  existing public.ai_generations%rowtype;
  lim record;
  use record;
  new_id uuid;
begin
  select organization_id into org from public.projects where id = p_project_id;
  if org is null then
    raise exception 'project not found' using errcode = 'P0002';
  end if;
  perform ai_internal.lock_organization(org);
  select * into existing from public.ai_generations where project_id = p_project_id and kind = p_kind and subject_key = p_subject_key
    and input_hash = p_input_hash and status in ('pending', 'succeeded');
  if existing.id is not null then
    if existing.status = 'succeeded' then
      return jsonb_build_object('status', 'cached', 'id', existing.id);
    end if;
    if existing.created_at > now() - interval '3 minutes' then
      return jsonb_build_object('status', 'in_flight', 'id', existing.id);
    end if;
    update public.ai_generations set status = 'failed', error_code = 'ABANDONED', finished_at = now() where id = existing.id;
  end if;
  select * into lim from ai_internal.limits(org);
  select * into use from ai_internal.used(org, p_project_id);
  if use.used_project >= lim.project_limit then
    raise exception 'AI request limit reached for this project' using errcode = 'AI001';
  end if;
  if use.used_org >= lim.org_limit then
    raise exception 'AI request limit reached for this organization' using errcode = 'AI002';
  end if;
  insert into public.ai_generations (project_id, organization_id, kind, subject_key, input_hash, evidence_digest, evidence_as_of,
    prompt_version, provider, model, requested_by)
  values (p_project_id, org, p_kind, p_subject_key, p_input_hash, p_evidence_digest, p_evidence_as_of, p_prompt_version, p_provider,
    p_model, p_actor)
  returning id into new_id;
  return jsonb_build_object('status', 'reserved', 'id', new_id);
end;
$$;

-- One more attempt for a pending generation (at most 3 in all), under the same limits.
create function public.ai_reserve_retry(p_generation_id uuid)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  row_ public.ai_generations%rowtype;
  lim record;
  use record;
begin
  select * into row_ from public.ai_generations where id = p_generation_id;
  if row_.id is null or row_.status <> 'pending' then
    raise exception 'generation is not pending' using errcode = 'AI003';
  end if;
  perform ai_internal.lock_organization(row_.organization_id);
  select * into row_ from public.ai_generations where id = p_generation_id for update;
  if row_.attempts >= 3 then
    raise exception 'no attempts left' using errcode = 'AI003';
  end if;
  select * into lim from ai_internal.limits(row_.organization_id);
  select * into use from ai_internal.used(row_.organization_id, row_.project_id);
  if use.used_project >= lim.project_limit then
    raise exception 'AI request limit reached for this project' using errcode = 'AI001';
  end if;
  if use.used_org >= lim.org_limit then
    raise exception 'AI request limit reached for this organization' using errcode = 'AI002';
  end if;
  update public.ai_generations set attempts = attempts + 1 where id = p_generation_id;
  return jsonb_build_object('attempts', row_.attempts + 1);
end;
$$;

create function public.ai_finish_generation(p_generation_id uuid, p_output jsonb, p_sources jsonb, p_rejected integer,
  p_input_tokens integer, p_output_tokens integer)
returns void
language plpgsql
set search_path = ''
as $$
begin
  update public.ai_generations set status = 'succeeded', output = p_output, sources = p_sources, rejected_items = p_rejected,
    input_tokens = p_input_tokens, output_tokens = p_output_tokens, finished_at = now()
  where id = p_generation_id and status = 'pending';
  if not found then
    raise exception 'generation is not pending' using errcode = 'AI003';
  end if;
end;
$$;

create function public.ai_fail_generation(p_generation_id uuid, p_code text, p_input_tokens integer, p_output_tokens integer)
returns void
language sql
set search_path = ''
as $$
  update public.ai_generations set status = 'failed', error_code = p_code, input_tokens = p_input_tokens,
    output_tokens = p_output_tokens, finished_at = now()
  where id = p_generation_id and status = 'pending';
$$;

-- ---------------------------------------------------------------------------
-- Action Plan: the one place where task transitions are defined
-- ---------------------------------------------------------------------------

-- Transitions a user may make. Integration transitions (approved → applied by an integration, applied → verified) are
-- not defined yet: no integration writes in this milestone, so they are refused.
create function ai_internal.task_transition_allowed(p_from text, p_to text, p_from_completion text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select (p_from, p_to) in (('suggested', 'in_progress'), ('suggested', 'applied'), ('suggested', 'rejected'),
    ('in_progress', 'applied'), ('in_progress', 'suggested'), ('in_progress', 'rejected'), ('rejected', 'suggested'))
    -- Reopening a completion is allowed only for a manual one.
    or (p_from = 'applied' and p_to = 'in_progress' and p_from_completion = 'manual');
$$;

create function public.seo_task_transition(p_task_id uuid, p_project_id uuid, p_to text, p_actor text)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  task public.seo_tasks%rowtype;
  completion text;
begin
  select * into task from public.seo_tasks where id = p_task_id and project_id = p_project_id for update;
  if task.id is null then
    raise exception 'task not found' using errcode = 'P0002';
  end if;
  if not ai_internal.task_transition_allowed(task.status, p_to, task.completion_source) then
    raise exception 'transition % -> % is not allowed', task.status, p_to using errcode = 'TS001';
  end if;
  completion := case when p_to = 'applied' then 'manual' else null end;
  update public.seo_tasks set status = p_to, completion_source = completion, updated_by = p_actor, updated_at = now(),
    status_changed_at = now()
  where id = p_task_id;
  insert into public.seo_task_events (task_id, project_id, organization_id, event, from_status, to_status, completion_source, actor)
  values (task.id, task.project_id, task.organization_id, 'status', task.status, p_to, completion, p_actor);
  return jsonb_build_object('id', task.id, 'status', p_to, 'completion_source', completion);
end;
$$;

-- Creates a task (status suggested). A second open task for the same recommendation, suggestion or plan item returns
-- the first.
create function public.seo_task_create(p_project_id uuid, p_task jsonb, p_actor text)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  org uuid;
  new_id uuid;
  existing uuid;
begin
  select organization_id into org from public.projects where id = p_project_id;
  if org is null then
    raise exception 'project not found' using errcode = 'P0002';
  end if;
  select id into existing from public.seo_tasks where project_id = p_project_id and source = p_task ->> 'source'
    and source_ref = p_task ->> 'source_ref' and source in ('recommendation', 'suggestion', 'ai_plan') and status <> 'rejected';
  if existing is not null then
    return jsonb_build_object('id', existing, 'created', false);
  end if;
  insert into public.seo_tasks (project_id, organization_id, source, source_ref, title, action, rationale, evidence, page_display,
    page_key, priority, effort, horizon, dependencies, expected_outcome, verification_method, created_by, updated_by)
  values (p_project_id, org, p_task ->> 'source', p_task ->> 'source_ref', p_task ->> 'title', p_task ->> 'action',
    p_task ->> 'rationale', coalesce(p_task -> 'evidence', '[]'), p_task ->> 'page_display',
    case when p_task ->> 'page_key' ~ '^[0-9a-f]{64}$' then decode(p_task ->> 'page_key', 'hex') end,
    p_task ->> 'priority', p_task ->> 'effort', coalesce(p_task ->> 'horizon', 'week'),
    coalesce(array(select jsonb_array_elements_text(coalesce(p_task -> 'dependencies', '[]'))), '{}'),
    p_task ->> 'expected_outcome', p_task ->> 'verification_method', p_actor, p_actor)
  returning id into new_id;
  insert into public.seo_task_events (task_id, project_id, organization_id, event, to_status, actor)
  values (new_id, p_project_id, org, 'created', 'suggested', p_actor);
  return jsonb_build_object('id', new_id, 'created', true);
end;
$$;

-- Edits the user-editable fields. Status changes go through seo_task_transition only.
create function public.seo_task_update(p_task_id uuid, p_project_id uuid, p_changes jsonb, p_actor text)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  task public.seo_tasks%rowtype;
begin
  if exists (select 1 from jsonb_object_keys(p_changes) as key where key not in ('title', 'action', 'notes', 'priority', 'effort',
      'horizon')) then
    raise exception 'only title, action, notes, priority, effort and horizon can be edited' using errcode = '22023';
  end if;
  select * into task from public.seo_tasks where id = p_task_id and project_id = p_project_id for update;
  if task.id is null then
    raise exception 'task not found' using errcode = 'P0002';
  end if;
  update public.seo_tasks set
    title = coalesce(p_changes ->> 'title', title), action = coalesce(p_changes ->> 'action', action),
    notes = case when p_changes ? 'notes' then nullif(p_changes ->> 'notes', '') else notes end,
    priority = coalesce(p_changes ->> 'priority', priority), effort = coalesce(p_changes ->> 'effort', effort),
    horizon = coalesce(p_changes ->> 'horizon', horizon), updated_by = p_actor, updated_at = now()
  where id = p_task_id;
  insert into public.seo_task_events (task_id, project_id, organization_id, event, actor)
  values (task.id, task.project_id, task.organization_id, 'edited', p_actor);
  return jsonb_build_object('id', task.id);
end;
$$;

revoke all on function ai_internal.limits(uuid), ai_internal.used(uuid, uuid), ai_internal.lock_organization(uuid),
  ai_internal.task_transition_allowed(text, text, text), public.ai_usage(uuid),
  public.ai_reserve_generation(uuid, text, text, bytea, bytea, timestamptz, text, text, text, text), public.ai_reserve_retry(uuid),
  public.ai_finish_generation(uuid, jsonb, jsonb, integer, integer, integer), public.ai_fail_generation(uuid, text, integer, integer),
  public.seo_task_transition(uuid, uuid, text, text), public.seo_task_create(uuid, jsonb, text),
  public.seo_task_update(uuid, uuid, jsonb, text)
  from public, anon, authenticated;
grant execute on function ai_internal.limits(uuid), ai_internal.used(uuid, uuid), ai_internal.lock_organization(uuid),
  ai_internal.task_transition_allowed(text, text, text), public.ai_usage(uuid),
  public.ai_reserve_generation(uuid, text, text, bytea, bytea, timestamptz, text, text, text, text), public.ai_reserve_retry(uuid),
  public.ai_finish_generation(uuid, jsonb, jsonb, integer, integer, integer), public.ai_fail_generation(uuid, text, integer, integer),
  public.seo_task_transition(uuid, uuid, text, text), public.seo_task_create(uuid, jsonb, text),
  public.seo_task_update(uuid, uuid, jsonb, text)
  to service_role;
