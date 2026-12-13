-- M6 WordPress action engine, functions (service_role only). docs/architecture/m6-wordpress-action-engine.md §11.
--
-- The Edge Functions authenticate the user (Clerk) and pass the user id as p_actor; every function that acts for a
-- person checks that person's role here, against organization_members (approve, apply and roll back: owner or admin;
-- propose, reject, mark done and check again: owner, admin or editor). Executable-task transitions are defined in
-- one place (ai_internal.action_transition_allowed) and every change appends a seo_task_events row in the same
-- transaction. Errors: P0002 not found, TS001 transition not allowed, WA001 role, WA002 stale revision, WA003 approval
-- no longer valid, WA004 / WA005 daily write / rollback limit, WA006 WordPress connection not usable, WA009 not an
-- executable task, WA010 value refused, 22023 invalid input.

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create function wp_internal.member_role(p_organization_id uuid, p_actor text)
returns text
language sql
stable
set search_path = ''
as $$
  select role from public.organization_members where organization_id = p_organization_id and user_id = p_actor;
$$;

create function wp_internal.require_role(p_organization_id uuid, p_actor text, p_roles text[])
returns text
language plpgsql
stable
set search_path = ''
as $$
declare
  found_role text := wp_internal.member_role(p_organization_id, p_actor);
begin
  if found_role is null or not (found_role = any (p_roles)) then
    raise exception 'this role may not perform the action' using errcode = 'WA001';
  end if;
  return found_role;
end;
$$;

create function wp_internal.sha256_hex(p_value text)
returns text
language sql
immutable
strict
set search_path = ''
as $$
  select encode(sha256(convert_to(p_value, 'UTF8')), 'hex');
$$;

-- The approval digest (the same bytes as _shared/actions/digest.ts). Strict: any missing part gives null, which never
-- equals a stored digest.
create function wp_internal.approval_digest(p_project_id uuid, p_connection_id uuid, p_object_type text, p_object_id bigint,
  p_field text, p_before_hash text, p_proposed_value text, p_revision integer, p_approver text)
returns text
language sql
immutable
strict
set search_path = ''
as $$
  select wp_internal.sha256_hex(array_to_string(array['asimply-approval-v1', p_project_id::text, p_connection_id::text, p_object_type,
    p_object_id::text, p_field, p_before_hash, wp_internal.sha256_hex(p_proposed_value), p_revision::text, p_approver], E'\n'));
$$;

-- The hard value rules (the same as _shared/actions/values.ts, which also reports warnings). Null: acceptable.
create function wp_internal.value_problem(p_field text, p_value text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_value is null or btrim(p_value) = '' then 'EMPTY'
    when char_length(p_value) > case p_field when 'title' then 300 else 1000 end then 'TOO_LONG'
    when p_value ~ '[\x01-\x1f\x7f-\x9f‪-‮⁦-⁩]' then 'CONTROL_CHARACTERS'
    when p_value ~ '<\/?[A-Za-z][^>]*>' or position('<!--' in p_value) > 0 then 'HTML_NOT_ALLOWED'
    when p_value ~ '%%[^%[:space:]]+%%' or p_value ~ '%[A-Za-z_][A-Za-z0-9_]*%' then 'TEMPLATE_VARIABLE'
  end;
$$;

-- Event details: known keys only, scalar values (warnings: a list of codes), strings capped and URL-masked.
create function wp_internal.clean_details(p_details jsonb)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select nullif(coalesce(jsonb_object_agg(item.key, case
      when jsonb_typeof(item.value) = 'string' then to_jsonb(left(audit_internal.mask_text(item.value #>> '{}'), 300))
      when jsonb_typeof(item.value) = 'array' then (select coalesce(jsonb_agg(left(code.value, 64)), '[]'::jsonb)
        from jsonb_array_elements_text(item.value) with ordinality as code(value, position) where code.position <= 10)
      else item.value end), '{}'::jsonb), '{}'::jsonb)
  from jsonb_each(case when jsonb_typeof(p_details) = 'object' then p_details else '{}'::jsonb end) as item
  where item.key = any (array['revision', 'operation', 'operation_key', 'http_status', 'code', 'message', 'before_hash', 'proposed_hash',
      'applied_hash', 'current_hash', 'expected_hash', 'observed_hash', 'observed_value', 'matched', 'attempt', 'next_check_at', 'warnings',
      'outcome', 'replayed', 'field', 'object_type', 'object_id', 'seo_plugin', 'manual', 'approved_role', 'action_type', 'reconciled'])
    and (jsonb_typeof(item.value) in ('string', 'number', 'boolean', 'null')
      or (item.key = 'warnings' and jsonb_typeof(item.value) = 'array'));
$$;

-- Daily limits per site (the connection) and their use in the last 24 hours. Each operation key counts once, however
-- many attempts it took.
create function wp_internal.limits(p_organization_id uuid, out writes integer, out rollbacks integer)
language sql
stable
set search_path = ''
as $$
  select coalesce((select max_wp_writes_per_site_day from public.organization_usage_limits where organization_id = p_organization_id), 10),
         coalesce((select max_wp_rollbacks_per_site_day from public.organization_usage_limits where organization_id = p_organization_id), 10);
$$;

create function wp_internal.used(p_connection_id uuid, out writes integer, out rollbacks integer)
language sql
stable
set search_path = ''
as $$
  select (count(*) filter (where kind = 'apply'))::integer, (count(*) filter (where kind = 'rollback'))::integer
  from public.wp_write_operations where connection_id = p_connection_id and created_at > now() - interval '24 hours';
$$;

create function public.wp_limits(p_project_id uuid)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  org uuid;
  conn uuid;
  lim record;
  use record;
begin
  select organization_id into org from public.projects where id = p_project_id;
  if org is null then
    raise exception 'project not found' using errcode = 'P0002';
  end if;
  select id into conn from public.wp_connections where project_id = p_project_id;
  select * into lim from wp_internal.limits(org);
  select * into use from wp_internal.used(conn);
  return jsonb_build_object('writes_per_day', lim.writes, 'writes_used', coalesce(use.writes, 0), 'rollbacks_per_day', lim.rollbacks,
    'rollbacks_used', coalesce(use.rollbacks, 0));
end;
$$;

-- ---------------------------------------------------------------------------
-- The one place where executable-task transitions are defined
-- ---------------------------------------------------------------------------

-- (from status, to status, event, operation in flight or started). Manual tasks keep ai_internal.task_transition_allowed.
create function ai_internal.action_transition_allowed(p_from text, p_to text, p_event text, p_operation text, p_from_completion text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select (p_from, p_to, p_event, coalesce(p_operation, '-')) in (
    -- A proposal (owner, admin, editor) is a new revision awaiting approval; it clears any earlier approval.
    ('suggested', 'awaiting_approval', 'proposed', '-'), ('awaiting_approval', 'awaiting_approval', 'proposed', '-'),
    ('approved', 'awaiting_approval', 'proposed', '-'), ('failed', 'awaiting_approval', 'proposed', '-'),
    ('rolled_back', 'awaiting_approval', 'proposed', '-'),
    -- Approval (owner, admin); a failed task may be approved again to retry the same revision.
    ('awaiting_approval', 'approved', 'approved', '-'), ('failed', 'approved', 'approved', '-'),
    -- People: reject, reopen, or mark done by hand (a manual completion, never verified).
    ('suggested', 'rejected', 'status', '-'), ('awaiting_approval', 'rejected', 'status', '-'), ('approved', 'rejected', 'status', '-'),
    ('failed', 'rejected', 'status', '-'), ('rolled_back', 'rejected', 'status', '-'), ('rejected', 'suggested', 'status', '-'),
    ('suggested', 'applied', 'status', '-'), ('awaiting_approval', 'applied', 'status', '-'), ('approved', 'applied', 'status', '-'),
    ('failed', 'applied', 'status', '-'),
    -- Apply: an owner or admin starts it, the worker finishes it. Uncertain (sent, no definite answer) stays in progress.
    -- A failed apply (not a conflict) may be started again while its approval still holds (seo_action_begin checks).
    ('approved', 'in_progress', 'apply_attempt', 'apply'), ('failed', 'in_progress', 'apply_attempt', 'apply'),
    ('in_progress', 'in_progress', 'apply_attempt', 'apply'),
    ('in_progress', 'in_progress', 'uncertain', 'apply'), ('in_progress', 'in_progress', 'error', 'apply'),
    ('in_progress', 'applied', 'applied', 'apply'), ('in_progress', 'failed', 'conflict', 'apply'),
    ('in_progress', 'failed', 'error', 'apply'),
    -- Verification of a change Asimply applied.
    ('applied', 'applied', 'verify_attempt', '-'), ('applied', 'applied', 'verify_failed', '-'), ('applied', 'verified', 'verified', '-'),
    -- Rollback: an owner or admin starts it, the worker finishes it. A refused or failed rollback leaves the applied
    -- change in place (the task returns to applied or verified); a later edit on the site is never overwritten.
    ('applied', 'applied', 'conflict', '-'), ('verified', 'verified', 'conflict', '-'),
    ('applied', 'in_progress', 'rollback_attempt', 'rollback'), ('verified', 'in_progress', 'rollback_attempt', 'rollback'),
    ('in_progress', 'in_progress', 'rollback_attempt', 'rollback'), ('in_progress', 'in_progress', 'uncertain', 'rollback'),
    ('in_progress', 'in_progress', 'error', 'rollback'), ('in_progress', 'rolled_back', 'rolled_back', 'rollback'),
    ('in_progress', 'applied', 'conflict', 'rollback'), ('in_progress', 'applied', 'error', 'rollback'),
    ('in_progress', 'verified', 'conflict', 'rollback'), ('in_progress', 'verified', 'error', 'rollback'),
    -- After a rollback: one observation of the public page (recorded, never a state change).
    ('rolled_back', 'rolled_back', 'verify_attempt', '-'))
    -- Reopening a completion is allowed only for one made by hand.
    or (p_from = 'applied' and p_to = 'suggested' and p_event = 'status' and p_from_completion = 'manual');
$$;

-- Moves a locked executable task (status and completion) and appends its event, or refuses with TS001.
create function ai_internal.action_step(p_task public.seo_tasks, p_operation text, p_to text, p_event text, p_actor text, p_details jsonb)
returns void
language plpgsql
set search_path = ''
as $$
declare
  completion text := case when p_to in ('applied', 'verified') then case when p_event = 'status' then 'manual' else 'integration' end end;
begin
  if not ai_internal.action_transition_allowed(p_task.status, p_to, p_event, p_operation, p_task.completion_source) then
    raise exception 'transition % -> % (%) is not allowed', p_task.status, p_to, p_event using errcode = 'TS001';
  end if;
  if p_to <> p_task.status or completion is distinct from p_task.completion_source then
    update public.seo_tasks set status = p_to, completion_source = completion, updated_by = p_actor, updated_at = now(),
      status_changed_at = case when p_to <> p_task.status then now() else status_changed_at end
    where id = p_task.id;
  end if;
  insert into public.seo_task_events (task_id, project_id, organization_id, event, from_status, to_status, completion_source, actor, details)
  values (p_task.id, p_task.project_id, p_task.organization_id, p_event, p_task.status, p_to, completion, p_actor,
    wp_internal.clean_details(p_details));
end;
$$;

create function wp_internal.locked_task(p_task_id uuid, p_project_id uuid)
returns public.seo_tasks
language plpgsql
set search_path = ''
as $$
declare
  task public.seo_tasks%rowtype;
begin
  select * into task from public.seo_tasks where id = p_task_id and project_id = p_project_id for update;
  if task.id is null then
    raise exception 'task not found' using errcode = 'P0002';
  end if;
  if task.action_type is null then
    raise exception 'not an executable task' using errcode = 'WA009';
  end if;
  return task;
end;
$$;

-- ---------------------------------------------------------------------------
-- Tasks: creation and manual status changes (create or replace keeps the grants)
-- ---------------------------------------------------------------------------

-- As 20261219090100, plus audit-finding tasks and executable tasks (action_type, with the original page URL and an
-- optional draft value, for example a saved AI suggestion). A second open executable task for the same page and field
-- returns the first.
CREATE OR REPLACE FUNCTION public.seo_task_create(p_project_id uuid, p_task jsonb, p_actor text)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path TO ''
AS $function$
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
    and source_ref = p_task ->> 'source_ref' and source in ('recommendation', 'suggestion', 'ai_plan', 'audit_finding') and status <> 'rejected';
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
$function$;

-- As 20261219090100 for manual tasks (unchanged). Executable tasks use the executable allow-list: a person (owner, admin
-- or editor, checked here) may reject, reopen or mark one done by hand; an approval in place is cleared.
CREATE OR REPLACE FUNCTION public.seo_task_transition(p_task_id uuid, p_project_id uuid, p_to text, p_actor text)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path TO ''
AS $function$
declare
  task public.seo_tasks%rowtype;
  completion text;
begin
  select * into task from public.seo_tasks where id = p_task_id and project_id = p_project_id for update;
  if task.id is null then
    raise exception 'task not found' using errcode = 'P0002';
  end if;
  if task.action_type is null then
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
  end if;
  perform wp_internal.require_role(task.organization_id, p_actor, array['owner', 'admin', 'editor']);
  perform ai_internal.action_step(task, null, p_to, 'status', p_actor,
    case when p_to = 'applied' then jsonb_build_object('manual', true) end);
  update public.seo_task_executions set approval_digest = null, approved_revision = null, approved_by = null, approved_role = null,
    approved_at = null, updated_at = now()
  where task_id = task.id;
  completion := case when p_to = 'applied' then 'manual' else null end;
  return jsonb_build_object('id', task.id, 'status', p_to, 'completion_source', completion);
end;
$function$;

-- ---------------------------------------------------------------------------
-- Proposal and approval
-- ---------------------------------------------------------------------------

-- A proposal read from the site: {connection_id, object_type, object_id, before_value, before_hash, proposed_value,
-- warnings}. The value rules are checked again here; the before hash must be the SHA-256 of the before value.
create function public.seo_action_propose(p_task_id uuid, p_project_id uuid, p_actor text, p_proposal jsonb)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  task public.seo_tasks%rowtype;
  ex public.seo_task_executions%rowtype;
  conn public.wp_connections%rowtype;
  proposed text := p_proposal ->> 'proposed_value';
  before text := p_proposal ->> 'before_value';
  problem text;
begin
  task := wp_internal.locked_task(p_task_id, p_project_id);
  perform wp_internal.require_role(task.organization_id, p_actor, array['owner', 'admin', 'editor']);
  select * into ex from public.seo_task_executions where task_id = task.id for update;
  select * into conn from public.wp_connections where project_id = p_project_id;
  if conn.id is null or conn.status <> 'active' or not conn.seo_plugin_supported
    or conn.id::text is distinct from p_proposal ->> 'connection_id' then
    raise exception 'the WordPress connection is not usable' using errcode = 'WA006';
  end if;
  if coalesce(p_proposal ->> 'object_type', '') not in ('post', 'page') or coalesce(p_proposal ->> 'object_id', '') !~ '^[1-9][0-9]{0,17}$'
    or before is null or p_proposal ->> 'before_hash' is distinct from wp_internal.sha256_hex(before)
    or jsonb_typeof(coalesce(p_proposal -> 'warnings', '[]'::jsonb)) <> 'array' then
    raise exception 'invalid proposal' using errcode = '22023';
  end if;
  problem := wp_internal.value_problem(ex.field, proposed);
  if problem is null and proposed = before then
    problem := 'UNCHANGED';
  end if;
  if problem is not null then
    raise exception 'the value is refused: %', problem using errcode = 'WA010';
  end if;
  perform ai_internal.action_step(task, null, 'awaiting_approval', 'proposed', p_actor, jsonb_build_object('revision', ex.revision + 1,
    'before_hash', p_proposal ->> 'before_hash', 'proposed_hash', wp_internal.sha256_hex(proposed), 'object_type', p_proposal ->> 'object_type',
    'object_id', (p_proposal ->> 'object_id')::bigint, 'field', ex.field,
    'warnings', (select coalesce(jsonb_agg(item ->> 'code'), '[]'::jsonb) from jsonb_array_elements(coalesce(p_proposal -> 'warnings', '[]'::jsonb)) as item)));
  update public.seo_task_executions set revision = revision + 1, wp_object_type = p_proposal ->> 'object_type',
    wp_object_id = (p_proposal ->> 'object_id')::bigint, before_value = before, before_hash = p_proposal ->> 'before_hash',
    proposed_value = proposed, proposed_by = p_actor, proposed_at = now(), proposal_connection_id = conn.id,
    warnings = coalesce(p_proposal -> 'warnings', '[]'::jsonb), approval_digest = null, approved_revision = null, approved_by = null,
    approved_role = null, approved_at = null, operation = null, operation_state = null, applied_hash = null, applied_at = null,
    verified_at = null, last_check_at = null, next_check_at = null, verify_attempts = 0, last_observed_value = null,
    failure_code = null, failure_message = null, rolled_back_at = null, updated_at = now()
  where task_id = task.id;
  return jsonb_build_object('revision', ex.revision + 1);
end;
$$;

-- Approves exactly one revision (owner or admin). The digest binds the approval to the project, the connection, the
-- object, the field, the before hash, the proposed value, the revision and the approving user.
create function public.seo_action_approve(p_task_id uuid, p_project_id uuid, p_revision integer, p_actor text)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  task public.seo_tasks%rowtype;
  ex public.seo_task_executions%rowtype;
  conn public.wp_connections%rowtype;
  approver_role text;
  digest text;
begin
  task := wp_internal.locked_task(p_task_id, p_project_id);
  approver_role := wp_internal.require_role(task.organization_id, p_actor, array['owner', 'admin']);
  select * into ex from public.seo_task_executions where task_id = task.id for update;
  if ex.revision < 1 or ex.revision is distinct from p_revision or ex.before_hash is null or ex.proposed_value is null then
    raise exception 'the proposal changed; review the current revision' using errcode = 'WA002';
  end if;
  select * into conn from public.wp_connections where project_id = p_project_id;
  if conn.id is null or conn.status <> 'active' or conn.id is distinct from ex.proposal_connection_id then
    raise exception 'the WordPress connection is not usable' using errcode = 'WA006';
  end if;
  digest := wp_internal.approval_digest(p_project_id, conn.id, ex.wp_object_type, ex.wp_object_id, ex.field, ex.before_hash,
    ex.proposed_value, ex.revision, p_actor);
  if digest is null or wp_internal.value_problem(ex.field, ex.proposed_value) is not null then
    raise exception 'the proposal cannot be approved' using errcode = 'WA003';
  end if;
  perform ai_internal.action_step(task, null, 'approved', 'approved', p_actor,
    jsonb_build_object('revision', ex.revision, 'approved_role', approver_role));
  update public.seo_task_executions set approval_digest = digest, approved_revision = ex.revision, approved_by = p_actor,
    approved_role = approver_role, approved_at = now(), failure_code = null, failure_message = null, updated_at = now()
  where task_id = task.id;
  return jsonb_build_object('revision', ex.revision);
end;
$$;

-- Whether the stored approval still holds for the current state (recomputed digest, approver still owner or admin).
create function wp_internal.approval_holds(p_task public.seo_tasks, p_ex public.seo_task_executions, p_connection_id uuid)
returns boolean
language sql
stable
set search_path = ''
as $$
  select p_ex.approval_digest is not null and p_ex.approved_revision = p_ex.revision
    and p_ex.approval_digest = wp_internal.approval_digest(p_task.project_id, p_connection_id, p_ex.wp_object_type, p_ex.wp_object_id,
      p_ex.field, p_ex.before_hash, p_ex.proposed_value, p_ex.revision, p_ex.approved_by)
    and coalesce(wp_internal.member_role(p_task.organization_id, p_ex.approved_by) in ('owner', 'admin'), false);
$$;

-- ---------------------------------------------------------------------------
-- Writes: start, claim (before every attempt), finish
-- ---------------------------------------------------------------------------

-- Starts an apply (the approved revision) or a rollback (owner or admin). Counts the write against the site's daily
-- limit under a row lock on the connection and creates the durable operation key the worker writes with.
create function public.seo_action_begin(p_task_id uuid, p_project_id uuid, p_operation text, p_revision integer, p_actor text)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  task public.seo_tasks%rowtype;
  ex public.seo_task_executions%rowtype;
  conn public.wp_connections%rowtype;
  lim record;
  use record;
  attempt integer;
  key text;
begin
  if p_operation not in ('apply', 'rollback') then
    raise exception 'unknown operation' using errcode = '22023';
  end if;
  task := wp_internal.locked_task(p_task_id, p_project_id);
  perform wp_internal.require_role(task.organization_id, p_actor, array['owner', 'admin']);
  select * into ex from public.seo_task_executions where task_id = task.id for update;
  -- The per-site row lock: limits are counted atomically and writes to one site are serialized.
  select * into conn from public.wp_connections where project_id = p_project_id for update;
  if conn.id is null or conn.status <> 'active' or not conn.seo_plugin_supported then
    raise exception 'the WordPress connection is not usable' using errcode = 'WA006';
  end if;
  select * into lim from wp_internal.limits(task.organization_id);
  select * into use from wp_internal.used(conn.id);
  if p_operation = 'apply' then
    -- A failed apply may be retried under the same approval; a conflict needs a new proposal.
    if task.status not in ('approved', 'failed') or (task.status = 'failed' and ex.failure_code is not distinct from 'WP_CONFLICT') then
      raise exception 'only an approved task can be applied' using errcode = 'TS001';
    end if;
    if p_revision is distinct from ex.revision then
      raise exception 'the proposal changed; review the current revision' using errcode = 'WA002';
    end if;
    if conn.id is distinct from ex.proposal_connection_id or not wp_internal.approval_holds(task, ex, conn.id) then
      raise exception 'the approval no longer matches the task' using errcode = 'WA003';
    end if;
    if use.writes >= lim.writes then
      raise exception 'daily write limit reached for this site' using errcode = 'WA004';
    end if;
    select count(*) + 1 into attempt from public.wp_write_operations where task_id = task.id and kind = 'apply' and revision = ex.revision;
    key := format('apply:%s:r%s:%s', task.id, ex.revision, attempt);
    insert into public.wp_write_operations (operation_key, connection_id, project_id, organization_id, task_id, kind, revision, object_type,
      object_id, field, expected_hash, new_value_hash)
    values (key, conn.id, task.project_id, task.organization_id, task.id, 'apply', ex.revision, ex.wp_object_type, ex.wp_object_id, ex.field,
      ex.before_hash, wp_internal.sha256_hex(ex.proposed_value));
    perform ai_internal.action_step(task, 'apply', 'in_progress', 'apply_attempt', p_actor,
      jsonb_build_object('revision', ex.revision, 'operation', 'apply', 'operation_key', key));
  else
    if task.status not in ('applied', 'verified') or task.completion_source is distinct from 'integration' or ex.applied_hash is null
      or ex.before_value is null then
      raise exception 'only a change Asimply applied can be rolled back' using errcode = 'TS001';
    end if;
    if use.rollbacks >= lim.rollbacks then
      raise exception 'daily rollback limit reached for this site' using errcode = 'WA005';
    end if;
    select count(*) + 1 into attempt from public.wp_write_operations where task_id = task.id and kind = 'rollback';
    key := format('rollback:%s:r%s:%s', task.id, ex.revision, attempt);
    insert into public.wp_write_operations (operation_key, connection_id, project_id, organization_id, task_id, kind, revision, object_type,
      object_id, field, expected_hash, new_value_hash)
    values (key, conn.id, task.project_id, task.organization_id, task.id, 'rollback', ex.revision, ex.wp_object_type, ex.wp_object_id,
      ex.field, ex.applied_hash, ex.before_hash);
    perform ai_internal.action_step(task, 'rollback', 'in_progress', 'rollback_attempt', p_actor,
      jsonb_build_object('revision', ex.revision, 'operation', 'rollback', 'operation_key', key));
  end if;
  update public.seo_task_executions set operation = p_operation, operation_key = key, operation_state = 'queued', failure_code = null,
    failure_message = null, updated_at = now()
  where task_id = task.id;
  return jsonb_build_object('operation_key', key);
end;
$$;

-- Called by the worker immediately before every attempt of a write. Re-checks the task, the connection and (for an
-- apply) the approval digest, keeps writes to one site at least one second apart, and returns what to send. The
-- encrypted secret leaves the database only here, to the worker, which decrypts it in memory.
create function public.wp_claim_write(p_operation_key text)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  op public.wp_write_operations%rowtype;
  task public.seo_tasks%rowtype;
  ex public.seo_task_executions%rowtype;
  conn public.wp_connections%rowtype;
  new_value text;
  wait_seconds double precision;
begin
  select * into op from public.wp_write_operations where operation_key = p_operation_key for update;
  if op.id is null then
    raise exception 'operation not found' using errcode = 'P0002';
  end if;
  if op.state not in ('claimed', 'uncertain') then
    return jsonb_build_object('status', 'finished', 'state', op.state);
  end if;
  select * into task from public.seo_tasks where id = op.task_id for update;
  select * into ex from public.seo_task_executions where task_id = op.task_id for update;
  if task.status <> 'in_progress' or ex.operation_key is distinct from op.operation_key or ex.operation is distinct from op.kind then
    return jsonb_build_object('status', 'stale');
  end if;
  select * into conn from public.wp_connections where id = op.connection_id for update;
  if conn.status <> 'active' or conn.secret_ciphertext is null then
    return jsonb_build_object('status', 'refused', 'code', case when conn.status = 'reauth_required' then 'WP_AUTH' else 'WP_NOT_CONNECTED' end);
  end if;
  if op.attempts >= 10 then
    return jsonb_build_object('status', 'refused', 'code', 'WP_TOO_MANY_ATTEMPTS');
  end if;
  new_value := case op.kind when 'apply' then ex.proposed_value else ex.before_value end;
  if op.kind = 'apply' and (op.revision <> ex.revision or not wp_internal.approval_holds(task, ex, conn.id)) then
    return jsonb_build_object('status', 'refused', 'code', 'WP_APPROVAL_INVALID');
  end if;
  if wp_internal.sha256_hex(new_value) is distinct from op.new_value_hash then
    return jsonb_build_object('status', 'refused', 'code', 'WP_APPROVAL_INVALID');
  end if;
  if conn.last_write_at is not null then
    wait_seconds := 1.0 - extract(epoch from clock_timestamp() - conn.last_write_at);
    if wait_seconds > 0 then
      perform pg_sleep(least(wait_seconds, 1.0));
    end if;
  end if;
  update public.wp_connections set last_write_at = clock_timestamp() where id = conn.id;
  update public.wp_write_operations set attempts = attempts + 1, last_attempt_at = clock_timestamp() where id = op.id;
  update public.seo_task_executions set operation_state = case when operation_state = 'uncertain' then 'uncertain' else 'sent' end,
    updated_at = now()
  where task_id = task.id;
  return jsonb_build_object('status', 'ready', 'operation_key', op.operation_key, 'kind', op.kind, 'task_id', task.id,
    'project_id', task.project_id, 'connection_id', conn.id, 'site_url', conn.site_url, 'username', conn.username,
    'secret_ciphertext', encode(conn.secret_ciphertext, 'hex'), 'secret_nonce', encode(conn.secret_nonce, 'hex'), 'key_version', conn.key_version,
    'object_type', op.object_type, 'object_id', op.object_id, 'field', op.field, 'expected_hash', op.expected_hash, 'new_value', new_value,
    'new_value_hash', op.new_value_hash, 'attempt', op.attempts + 1,
    'approval', case when op.kind = 'apply' then jsonb_build_object('digest', ex.approval_digest, 'revision', ex.revision,
      'approver', ex.approved_by, 'before_hash', ex.before_hash, 'proposed_value', ex.proposed_value) end);
end;
$$;

-- Records the outcome of a write: applied | conflict | uncertain | not_applied (reconciled: the site still shows the old
-- value) | failed. An uncertain write is never marked failed: it stays uncertain until it is reconciled.
create function public.wp_finish_write(p_operation_key text, p_outcome text, p_details jsonb)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  op public.wp_write_operations%rowtype;
  task public.seo_tasks%rowtype;
  ex public.seo_task_executions%rowtype;
  code text := nullif(p_details ->> 'code', '');
  message text := left(nullif(p_details ->> 'message', ''), 500);
  back_to text;
  details jsonb := coalesce(p_details, '{}'::jsonb) || jsonb_build_object('operation_key', p_operation_key, 'outcome', p_outcome);
begin
  if p_outcome not in ('applied', 'conflict', 'uncertain', 'not_applied', 'failed') or (code is not null and code !~ '^[A-Z0-9_]{1,64}$') then
    raise exception 'invalid outcome' using errcode = '22023';
  end if;
  select * into op from public.wp_write_operations where operation_key = p_operation_key for update;
  if op.id is null then
    raise exception 'operation not found' using errcode = 'P0002';
  end if;
  if op.state in ('applied', 'conflict', 'failed') then
    return jsonb_build_object('status', 'finished', 'state', op.state);
  end if;
  select * into task from public.seo_tasks where id = op.task_id for update;
  select * into ex from public.seo_task_executions where task_id = op.task_id for update;
  if task.status <> 'in_progress' or ex.operation_key is distinct from op.operation_key then
    return jsonb_build_object('status', 'stale');
  end if;
  back_to := case when ex.verified_at is not null then 'verified' else 'applied' end;

  if p_outcome = 'uncertain' or (p_outcome = 'failed' and (op.state = 'uncertain' or ex.operation_state = 'uncertain')) then
    perform ai_internal.action_step(task, op.kind, 'in_progress', case when p_outcome = 'uncertain' then 'uncertain' else 'error' end,
      'asimply', details);
    update public.wp_write_operations set state = 'uncertain', result_code = coalesce(code, result_code) where id = op.id;
    update public.seo_task_executions set operation_state = 'uncertain', failure_code = case when p_outcome = 'failed' then coalesce(code, 'WP_UNCERTAIN') end,
      failure_message = case when p_outcome = 'failed' then message end, updated_at = now()
    where task_id = task.id;
    return jsonb_build_object('status', 'uncertain');
  end if;

  if op.kind = 'apply' then
    if p_outcome = 'applied' then
      perform ai_internal.action_step(task, 'apply', 'applied', 'applied', 'asimply', details || jsonb_build_object('applied_hash', op.new_value_hash));
      update public.seo_task_executions set operation = null, operation_state = null, applied_hash = op.new_value_hash, applied_at = now(),
        verified_at = null, last_check_at = null, next_check_at = now() + interval '1 minute', verify_attempts = 0, last_observed_value = null,
        failure_code = null, failure_message = null, updated_at = now()
      where task_id = task.id;
    elsif p_outcome = 'conflict' then
      perform ai_internal.action_step(task, 'apply', 'failed', 'conflict', 'asimply', details);
      update public.seo_task_executions set operation = null, operation_state = null, failure_code = 'WP_CONFLICT',
        failure_message = coalesce(message, 'The value changed on the site since the task was prepared. Propose the value again.'),
        updated_at = now()
      where task_id = task.id;
    else
      perform ai_internal.action_step(task, 'apply', 'failed', 'error', 'asimply', details);
      update public.seo_task_executions set operation = null, operation_state = null,
        failure_code = coalesce(code, case when p_outcome = 'not_applied' then 'WP_NOT_APPLIED' else 'WP_FAILED' end),
        failure_message = coalesce(message, 'The change was not applied.'), updated_at = now()
      where task_id = task.id;
    end if;
  else
    if p_outcome = 'applied' then
      perform ai_internal.action_step(task, 'rollback', 'rolled_back', 'rolled_back', 'asimply', details);
      update public.seo_task_executions set operation = null, operation_state = null, rolled_back_at = now(), next_check_at = null,
        failure_code = null, failure_message = null, updated_at = now()
      where task_id = task.id;
    elsif p_outcome = 'conflict' then
      perform ai_internal.action_step(task, 'rollback', back_to, 'conflict', 'asimply', details);
      update public.seo_task_executions set operation = null, operation_state = null, failure_code = 'WP_ROLLBACK_REFUSED',
        failure_message = coalesce(message, 'The value was changed on the site after Asimply applied it, so the rollback was refused to keep that edit.'),
        updated_at = now()
      where task_id = task.id;
    else
      perform ai_internal.action_step(task, 'rollback', back_to, 'error', 'asimply', details);
      update public.seo_task_executions set operation = null, operation_state = null,
        failure_code = coalesce(code, case when p_outcome = 'not_applied' then 'WP_NOT_APPLIED' else 'WP_FAILED' end),
        failure_message = coalesce(message, 'The rollback was not applied; the applied change is still in place.'), updated_at = now()
      where task_id = task.id;
    end if;
  end if;
  update public.wp_write_operations set state = case p_outcome when 'applied' then 'applied' when 'conflict' then 'conflict' else 'failed' end,
    result_code = code, finished_at = now()
  where id = op.id;
  return jsonb_build_object('status', 'finished', 'state', case p_outcome when 'applied' then 'applied' when 'conflict' then 'conflict' else 'failed' end);
end;
$$;

-- A rollback refused before any write: the field no longer holds the applied value (owner or admin).
create function public.seo_action_rollback_refused(p_task_id uuid, p_project_id uuid, p_actor text, p_details jsonb)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  task public.seo_tasks%rowtype;
begin
  task := wp_internal.locked_task(p_task_id, p_project_id);
  perform wp_internal.require_role(task.organization_id, p_actor, array['owner', 'admin']);
  if task.completion_source is distinct from 'integration' then
    raise exception 'only a change Asimply applied can be rolled back' using errcode = 'TS001';
  end if;
  perform ai_internal.action_step(task, null, task.status, 'conflict', p_actor, coalesce(p_details, '{}'::jsonb) || '{"operation":"rollback"}');
  update public.seo_task_executions set failure_code = 'WP_ROLLBACK_REFUSED',
    failure_message = 'The value was changed on the site after Asimply applied it, so the rollback was refused to keep that edit.',
    updated_at = now()
  where task_id = task.id;
  return jsonb_build_object('status', task.status);
end;
$$;

-- ---------------------------------------------------------------------------
-- Verification
-- ---------------------------------------------------------------------------

-- One check of the public page: matched | mismatch | unavailable (the page could not be read). Ignored when the task
-- is no longer an applied change (rolled back or reopened meanwhile). The worker acts as 'asimply'; a person (Check
-- again) needs the owner, admin or editor role.
create function public.seo_action_verify_result(p_task_id uuid, p_project_id uuid, p_result text, p_details jsonb,
  p_next_check_at timestamptz, p_actor text)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  task public.seo_tasks%rowtype;
  observed text := left(p_details ->> 'observed_value', 1000);
begin
  if p_result not in ('matched', 'mismatch', 'unavailable') then
    raise exception 'invalid result' using errcode = '22023';
  end if;
  task := wp_internal.locked_task(p_task_id, p_project_id);
  if p_actor <> 'asimply' then
    perform wp_internal.require_role(task.organization_id, p_actor, array['owner', 'admin', 'editor']);
  end if;
  if task.status <> 'applied' or task.completion_source is distinct from 'integration' then
    return jsonb_build_object('status', 'ignored');
  end if;
  perform ai_internal.action_step(task, null, case when p_result = 'matched' then 'verified' else 'applied' end,
    case p_result when 'matched' then 'verified' when 'mismatch' then 'verify_failed' else 'verify_attempt' end, p_actor, p_details);
  update public.seo_task_executions set last_check_at = now(), verify_attempts = verify_attempts + 1,
    verified_at = case when p_result = 'matched' then now() end,
    next_check_at = case when p_result = 'matched' then null else p_next_check_at end,
    last_observed_value = case when p_result = 'unavailable' then last_observed_value else observed end, updated_at = now()
  where task_id = task.id;
  return jsonb_build_object('status', case when p_result = 'matched' then 'verified' else 'applied' end);
end;
$$;

-- After a rollback, one observation of the public page (the worker, as 'asimply'): recorded in the history only.
create function public.seo_action_rollback_check(p_task_id uuid, p_project_id uuid, p_details jsonb)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  task public.seo_tasks%rowtype;
begin
  task := wp_internal.locked_task(p_task_id, p_project_id);
  if task.status <> 'rolled_back' then
    return jsonb_build_object('status', 'ignored');
  end if;
  perform ai_internal.action_step(task, null, 'rolled_back', 'verify_attempt', 'asimply',
    coalesce(p_details, '{}'::jsonb) || '{"operation":"rollback"}');
  update public.seo_task_executions set last_check_at = now(), last_observed_value = left(p_details ->> 'observed_value', 1000), updated_at = now()
  where task_id = task.id;
  return jsonb_build_object('status', 'recorded');
end;
$$;

-- ---------------------------------------------------------------------------
-- Connections
-- ---------------------------------------------------------------------------

-- Stores a connection after every check passed (owner or admin). The id is chosen before encryption (it is part of the
-- ciphertext's associated data), so it must match the project's existing connection when there is one.
create function public.wp_connection_save(p_project_id uuid, p_connection_id uuid, p_actor text, p_payload jsonb,
  p_secret_ciphertext bytea, p_secret_nonce bytea, p_key_version integer)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  org uuid;
  existing uuid;
begin
  select organization_id into org from public.projects where id = p_project_id;
  if org is null then
    raise exception 'project not found' using errcode = 'P0002';
  end if;
  perform wp_internal.require_role(org, p_actor, array['owner', 'admin']);
  select id into existing from public.wp_connections where project_id = p_project_id for update;
  if existing is not null and existing <> p_connection_id then
    raise exception 'the connection changed meanwhile' using errcode = 'WA006';
  end if;
  insert into public.wp_connections (id, project_id, organization_id, status, site_url, username, secret_ciphertext, secret_nonce,
    key_version, connector_version, wp_version, seo_plugin, seo_plugin_version, seo_plugin_supported, capabilities, checks, connected_by,
    connected_at, last_checked_at)
  values (p_connection_id, p_project_id, org, 'active', p_payload ->> 'site_url', p_payload ->> 'username', p_secret_ciphertext,
    p_secret_nonce, p_key_version, p_payload ->> 'connector_version', p_payload ->> 'wp_version', p_payload ->> 'seo_plugin',
    p_payload ->> 'seo_plugin_version', coalesce((p_payload ->> 'seo_plugin_supported')::boolean, false),
    coalesce(p_payload -> 'capabilities', '{}'::jsonb), coalesce(p_payload -> 'checks', '[]'::jsonb), p_actor, now(), now())
  on conflict (project_id) do update set status = 'active', site_url = excluded.site_url, username = excluded.username,
    secret_ciphertext = excluded.secret_ciphertext, secret_nonce = excluded.secret_nonce, key_version = excluded.key_version,
    connector_version = excluded.connector_version, wp_version = excluded.wp_version, seo_plugin = excluded.seo_plugin,
    seo_plugin_version = excluded.seo_plugin_version, seo_plugin_supported = excluded.seo_plugin_supported,
    capabilities = excluded.capabilities, checks = excluded.checks, connected_by = excluded.connected_by, connected_at = now(),
    last_checked_at = now(), last_error_code = null, last_error_at = null, disconnected_at = null, updated_at = now();
  return jsonb_build_object('id', p_connection_id);
end;
$$;

-- The result of a connection test on an active connection (owner or admin).
create function public.wp_connection_checked(p_project_id uuid, p_actor text, p_payload jsonb, p_error_code text)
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
  perform wp_internal.require_role(org, p_actor, array['owner', 'admin']);
  update public.wp_connections set
    connector_version = coalesce(p_payload ->> 'connector_version', connector_version),
    wp_version = coalesce(p_payload ->> 'wp_version', wp_version),
    seo_plugin = coalesce(p_payload ->> 'seo_plugin', seo_plugin),
    seo_plugin_version = case when p_payload ? 'seo_plugin_version' then p_payload ->> 'seo_plugin_version' else seo_plugin_version end,
    seo_plugin_supported = coalesce((p_payload ->> 'seo_plugin_supported')::boolean, seo_plugin_supported),
    capabilities = coalesce(p_payload -> 'capabilities', capabilities), checks = coalesce(p_payload -> 'checks', checks),
    last_checked_at = now(), last_error_code = p_error_code, last_error_at = case when p_error_code is null then last_error_at else now() end,
    updated_at = now()
  where project_id = p_project_id and status = 'active';
  return jsonb_build_object('updated', found);
end;
$$;

-- WordPress refused the stored Application Password (401): the secret is deleted and the owner must reconnect.
create function public.wp_connection_require_reauth(p_project_id uuid, p_code text)
returns void
language sql
set search_path = ''
as $$
  update public.wp_connections set status = 'reauth_required', secret_ciphertext = null, secret_nonce = null, key_version = null,
    last_error_code = coalesce(p_code, 'WP_AUTH'), last_error_at = now(), updated_at = now()
  where project_id = p_project_id and status = 'active';
$$;

-- Disconnect (owner or admin): the secret and the username are deleted; tasks and their history are kept.
create function public.wp_connection_disconnect(p_project_id uuid, p_actor text)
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
  perform wp_internal.require_role(org, p_actor, array['owner', 'admin']);
  update public.wp_connections set status = 'disconnected', username = null, secret_ciphertext = null, secret_nonce = null,
    key_version = null, disconnected_at = now(), updated_at = now()
  where project_id = p_project_id and status <> 'disconnected';
  return jsonb_build_object('disconnected', true);
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants: service_role only
-- ---------------------------------------------------------------------------

revoke all on function wp_internal.member_role(uuid, text), wp_internal.require_role(uuid, text, text[]), wp_internal.sha256_hex(text),
  wp_internal.approval_digest(uuid, uuid, text, bigint, text, text, text, integer, text), wp_internal.value_problem(text, text),
  wp_internal.clean_details(jsonb), wp_internal.limits(uuid), wp_internal.used(uuid), wp_internal.locked_task(uuid, uuid),
  wp_internal.approval_holds(public.seo_tasks, public.seo_task_executions, uuid),
  ai_internal.action_transition_allowed(text, text, text, text, text),
  ai_internal.action_step(public.seo_tasks, text, text, text, text, jsonb), public.wp_limits(uuid),
  public.seo_action_propose(uuid, uuid, text, jsonb), public.seo_action_approve(uuid, uuid, integer, text),
  public.seo_action_begin(uuid, uuid, text, integer, text), public.wp_claim_write(text), public.wp_finish_write(text, text, jsonb),
  public.seo_action_rollback_refused(uuid, uuid, text, jsonb), public.seo_action_rollback_check(uuid, uuid, jsonb),
  public.seo_action_verify_result(uuid, uuid, text, jsonb, timestamptz, text),
  public.wp_connection_save(uuid, uuid, text, jsonb, bytea, bytea, integer), public.wp_connection_checked(uuid, text, jsonb, text),
  public.wp_connection_require_reauth(uuid, text), public.wp_connection_disconnect(uuid, text)
  from public, anon, authenticated;
grant execute on function wp_internal.member_role(uuid, text), wp_internal.require_role(uuid, text, text[]), wp_internal.sha256_hex(text),
  wp_internal.approval_digest(uuid, uuid, text, bigint, text, text, text, integer, text), wp_internal.value_problem(text, text),
  wp_internal.clean_details(jsonb), wp_internal.limits(uuid), wp_internal.used(uuid), wp_internal.locked_task(uuid, uuid),
  wp_internal.approval_holds(public.seo_tasks, public.seo_task_executions, uuid),
  ai_internal.action_transition_allowed(text, text, text, text, text),
  ai_internal.action_step(public.seo_tasks, text, text, text, text, jsonb), public.wp_limits(uuid),
  public.seo_action_propose(uuid, uuid, text, jsonb), public.seo_action_approve(uuid, uuid, integer, text),
  public.seo_action_begin(uuid, uuid, text, integer, text), public.wp_claim_write(text), public.wp_finish_write(text, text, jsonb),
  public.seo_action_rollback_refused(uuid, uuid, text, jsonb), public.seo_action_rollback_check(uuid, uuid, jsonb),
  public.seo_action_verify_result(uuid, uuid, text, jsonb, timestamptz, text),
  public.wp_connection_save(uuid, uuid, text, jsonb, bytea, bytea, integer), public.wp_connection_checked(uuid, text, jsonb, text),
  public.wp_connection_require_reauth(uuid, text), public.wp_connection_disconnect(uuid, text)
  to service_role;
