-- M6 WordPress action engine, schema. docs/architecture/m6-wordpress-action-engine.md (§11 is the approved design).
--
-- * wp_connections: one WordPress connection per project (the verified site, an Application Password encrypted with
--   AES-256-GCM outside the database key, what the Asimply Connector reported). The secret is deleted on disconnect and
--   when WordPress refuses it (reauth_required).
-- * seo_tasks gains action_type: an executable task (set_seo_title / set_meta_description) is an Action Plan task like
--   any other; its execution state lives in seo_task_executions (one row per executable task).
-- * wp_write_operations: every write to a site under a durable operation key (the connector stores its first result per
--   key, so a retry never writes twice). Doubles as the ledger for the per-site daily limits.
-- * seo_task_events becomes truly append-only: a trigger refuses UPDATE and direct DELETE, even for the table owner;
--   only the cascade of its task's deletion removes events.
-- All new tables: forced RLS, no browser grant. Browsers reach them only through the wordpress and seo-ai Edge
-- Functions, which call the service-role functions in the next migration.

create schema wp_internal;
revoke all on schema wp_internal from public, anon, authenticated;
grant usage on schema wp_internal to service_role;

-- ---------------------------------------------------------------------------
-- Limits (no value: 10 writes and 10 rollbacks per site in the last 24 hours; at most 50)
-- ---------------------------------------------------------------------------

alter table public.organization_usage_limits
  add column max_wp_writes_per_site_day integer
    check (max_wp_writes_per_site_day is null or max_wp_writes_per_site_day between 0 and 50),
  add column max_wp_rollbacks_per_site_day integer
    check (max_wp_rollbacks_per_site_day is null or max_wp_rollbacks_per_site_day between 0 and 50);

-- Members keep reading exactly the columns they read before (ADR 0005 column allow-list; a table-level grant would
-- expose every new column). The WordPress limits are read through the wordpress function only.
revoke select on public.organization_usage_limits from authenticated;
grant select (organization_id, max_analysis_runs_per_day, max_firecrawl_requests_per_30_days, updated_at, max_site_runs_per_day,
  max_pages_per_site_run) on public.organization_usage_limits to authenticated;

-- ---------------------------------------------------------------------------
-- Connections
-- ---------------------------------------------------------------------------

create table public.wp_connections (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null unique,
  organization_id uuid not null,
  status text not null check (status in ('active', 'reauth_required', 'disconnected')),
  -- The project's verified site (origin only).
  site_url text not null check (length(site_url) <= 300 and site_url ~ '^https?://[a-z0-9.-]+(:[0-9]{1,5})?/$'),
  -- The dedicated WordPress user's login and Application Password (service_role only).
  username text check (username is null or length(username) between 1 and 60),
  secret_ciphertext bytea check (secret_ciphertext is null or length(secret_ciphertext) between 17 and 512),
  secret_nonce bytea check (secret_nonce is null or length(secret_nonce) = 12),
  key_version smallint check (key_version is null or key_version between 1 and 100),
  connector_version text check (connector_version is null or connector_version ~ '^[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}$'),
  wp_version text check (wp_version is null or wp_version ~ '^[0-9A-Za-z.+-]{1,32}$'),
  seo_plugin text check (seo_plugin is null or seo_plugin in ('yoast', 'rank_math', 'none')),
  seo_plugin_version text check (seo_plugin_version is null or seo_plugin_version ~ '^[0-9A-Za-z.+-]{1,32}$'),
  seo_plugin_supported boolean not null default false,
  capabilities jsonb not null default '{}' check (jsonb_typeof(capabilities) = 'object' and octet_length(capabilities::text) <= 2000),
  checks jsonb not null default '[]' check (jsonb_typeof(checks) = 'array' and jsonb_array_length(checks) <= 20
    and octet_length(checks::text) <= 8000),
  connected_by text not null check (length(btrim(connected_by)) between 1 and 200),
  connected_at timestamptz not null default now(),
  last_checked_at timestamptz,
  last_error_code text check (last_error_code is null or last_error_code ~ '^[A-Z0-9_]{1,64}$'),
  last_error_at timestamptz,
  disconnected_at timestamptz,
  -- The last write sent to the site: writes to one site are at least one second apart.
  last_write_at timestamptz,
  updated_at timestamptz not null default now(),
  foreign key (project_id, organization_id) references public.projects (id, organization_id) on delete cascade,
  unique (id, project_id, organization_id),
  constraint wp_connections_secret_pair check ((secret_ciphertext is null) = (secret_nonce is null)
    and (secret_ciphertext is null) = (key_version is null)),
  constraint wp_connections_active check (status <> 'active' or (secret_ciphertext is not null and username is not null)),
  constraint wp_connections_no_secret check (status = 'active' or secret_ciphertext is null),
  constraint wp_connections_disconnected check ((status = 'disconnected') = (disconnected_at is not null))
);

-- ---------------------------------------------------------------------------
-- Executable tasks
-- ---------------------------------------------------------------------------

alter table public.seo_tasks drop constraint seo_tasks_source_check;
alter table public.seo_tasks add constraint seo_tasks_source_check
  check (source in ('ai_plan', 'recommendation', 'suggestion', 'manual', 'audit_finding'));
alter table public.seo_tasks
  add column action_type text check (action_type is null or action_type in ('set_seo_title', 'set_meta_description')),
  add constraint seo_tasks_action_page check (action_type is null or page_key is not null);

drop index public.seo_tasks_open_source;
-- At most one open task per recommendation, suggestion, plan item or audit finding (unchanged for the first three).
create unique index seo_tasks_open_source on public.seo_tasks (project_id, source, source_ref)
  where source_ref is not null and source in ('recommendation', 'suggestion', 'ai_plan', 'audit_finding') and status not in ('rejected');
-- At most one open executable task per page and field, whatever created it: two tasks never race for one field.
create unique index seo_tasks_open_action on public.seo_tasks (project_id, page_key, action_type)
  where action_type is not null and status not in ('verified', 'rejected', 'rolled_back');

create table public.seo_task_executions (
  task_id uuid primary key references public.seo_tasks (id) on delete cascade,
  project_id uuid not null,
  organization_id uuid not null,
  action_type text not null check (action_type in ('set_seo_title', 'set_meta_description')),
  field text not null check (field in ('title', 'description')),
  -- The audited page's original URL (service_role only); the task's page_display is the masked form.
  target_url text check (target_url is null or (length(target_url) <= 2048 and target_url ~ '^https?://')),
  wp_object_type text check (wp_object_type is null or wp_object_type in ('post', 'page')),
  wp_object_id bigint check (wp_object_id is null or wp_object_id > 0),
  -- Increments on every proposal; an approval is valid for exactly one revision.
  revision integer not null default 0 check (revision >= 0),
  -- The raw stored WordPress value when the value was proposed ('' when absent) and its SHA-256 (hex).
  before_value text check (before_value is null or length(before_value) <= 4000),
  before_hash text check (before_hash is null or before_hash ~ '^[0-9a-f]{64}$'),
  -- A draft (revision 0, for example a saved AI suggestion) or the current proposal.
  proposed_value text check (proposed_value is null or length(proposed_value) <= 2000),
  proposed_by text check (proposed_by is null or length(btrim(proposed_by)) between 1 and 200),
  proposed_at timestamptz,
  proposal_connection_id uuid,
  warnings jsonb not null default '[]' check (jsonb_typeof(warnings) = 'array' and jsonb_array_length(warnings) <= 10
    and octet_length(warnings::text) <= 4000),
  -- Approval: a digest of project, connection, object, field, before hash, proposed value, revision and approver.
  approval_digest text check (approval_digest is null or approval_digest ~ '^[0-9a-f]{64}$'),
  approved_revision integer,
  approved_by text check (approved_by is null or length(btrim(approved_by)) between 1 and 200),
  approved_role text check (approved_role is null or approved_role in ('owner', 'admin')),
  approved_at timestamptz,
  -- The write in flight (apply or rollback) and its durable operation key.
  operation text check (operation is null or operation in ('apply', 'rollback')),
  operation_key text check (operation_key is null or operation_key ~ '^[a-z0-9:_-]{8,120}$'),
  operation_state text check (operation_state is null or operation_state in ('queued', 'sent', 'uncertain')),
  applied_hash text check (applied_hash is null or applied_hash ~ '^[0-9a-f]{64}$'),
  applied_at timestamptz,
  verified_at timestamptz,
  last_check_at timestamptz,
  next_check_at timestamptz,
  verify_attempts integer not null default 0 check (verify_attempts between 0 and 1000),
  last_observed_value text check (last_observed_value is null or length(last_observed_value) <= 1000),
  failure_code text check (failure_code is null or failure_code ~ '^[A-Z0-9_]{1,64}$'),
  failure_message text check (failure_message is null or length(failure_message) <= 500),
  rolled_back_at timestamptz,
  updated_at timestamptz not null default now(),
  foreign key (project_id, organization_id) references public.projects (id, organization_id) on delete cascade,
  check ((action_type = 'set_seo_title') = (field = 'title')),
  check ((wp_object_type is null) = (wp_object_id is null)),
  check ((before_value is null) = (before_hash is null)),
  check ((approval_digest is null) = (approved_revision is null) and (approval_digest is null) = (approved_by is null)
    and (approval_digest is null) = (approved_at is null) and (approval_digest is null) = (approved_role is null)),
  check ((operation is null) = (operation_state is null)),
  check (operation is null or operation_key is not null)
);

create table public.wp_write_operations (
  id uuid primary key default gen_random_uuid(),
  operation_key text not null unique check (operation_key ~ '^[a-z0-9:_-]{8,120}$'),
  connection_id uuid not null,
  project_id uuid not null,
  organization_id uuid not null,
  task_id uuid not null references public.seo_tasks (id) on delete cascade,
  kind text not null check (kind in ('apply', 'rollback')),
  revision integer not null check (revision >= 1),
  object_type text not null check (object_type in ('post', 'page')),
  object_id bigint not null check (object_id > 0),
  field text not null check (field in ('title', 'description')),
  expected_hash text not null check (expected_hash ~ '^[0-9a-f]{64}$'),
  new_value_hash text not null check (new_value_hash ~ '^[0-9a-f]{64}$'),
  -- claimed: created, maybe sent; uncertain: sent without a definite answer (reconciled by reading the field).
  state text not null default 'claimed' check (state in ('claimed', 'uncertain', 'applied', 'conflict', 'failed')),
  attempts integer not null default 0 check (attempts between 0 and 10),
  result_code text check (result_code is null or result_code ~ '^[A-Z0-9_]{1,64}$'),
  created_at timestamptz not null default now(),
  last_attempt_at timestamptz,
  finished_at timestamptz,
  foreign key (connection_id, project_id, organization_id)
    references public.wp_connections (id, project_id, organization_id) on delete cascade,
  check ((state in ('applied', 'conflict', 'failed')) = (finished_at is not null))
);
create index wp_write_operations_usage_idx on public.wp_write_operations (connection_id, kind, created_at);
create index wp_write_operations_task_idx on public.wp_write_operations (task_id, kind);

-- ---------------------------------------------------------------------------
-- Task events: new kinds, masked details, append-only
-- ---------------------------------------------------------------------------

alter table public.seo_task_events drop constraint seo_task_events_event_check;
alter table public.seo_task_events add constraint seo_task_events_event_check check (event in ('created', 'status', 'edited',
  'proposed', 'approved', 'apply_attempt', 'applied', 'uncertain', 'verify_attempt', 'verified', 'verify_failed',
  'rollback_attempt', 'rolled_back', 'conflict', 'error'));
-- Masked: hashes, HTTP status, codes, observed values; never credentials or page content.
alter table public.seo_task_events add column details jsonb
  check (details is null or (jsonb_typeof(details) = 'object' and octet_length(details::text) <= 4000));

-- UPDATE is always refused. DELETE only as the cascade of the task's deletion (project or organization deletion): the
-- task row is already gone when the cascade reaches its events. TRUNCATE stays a privilege of the table owner only
-- (the local backup restore replaces all data with it).
create function ai_internal.task_events_append_only()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    raise exception 'task events are append-only' using errcode = 'TE001';
  end if;
  if exists (select 1 from public.seo_tasks where id = old.task_id) then
    raise exception 'task events are append-only' using errcode = 'TE001';
  end if;
  return old;
end;
$$;
revoke all on function ai_internal.task_events_append_only() from public, anon, authenticated;

create trigger seo_task_events_append_only before update or delete on public.seo_task_events
  for each row execute function ai_internal.task_events_append_only();

-- ---------------------------------------------------------------------------
-- Row Level Security and grants: no browser role reads or writes these tables
-- ---------------------------------------------------------------------------

alter table public.wp_connections enable row level security;
alter table public.wp_connections force row level security;
alter table public.seo_task_executions enable row level security;
alter table public.seo_task_executions force row level security;
alter table public.wp_write_operations enable row level security;
alter table public.wp_write_operations force row level security;
-- No policies: browser roles have neither grants nor policies. service_role bypasses RLS.

revoke all on table public.wp_connections, public.seo_task_executions, public.wp_write_operations from public, anon, authenticated;
grant select, insert, update on table public.wp_connections, public.seo_task_executions, public.wp_write_operations to service_role;
revoke delete, truncate on table public.wp_connections, public.seo_task_executions, public.wp_write_operations from service_role;
