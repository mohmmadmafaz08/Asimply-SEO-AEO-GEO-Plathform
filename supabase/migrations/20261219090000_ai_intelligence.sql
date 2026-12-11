-- M5 AI Intelligence, schema and writers. docs/architecture/m5-ai-intelligence.md, ADR 0007.
--
-- * ai_project_authorizations: which project's data may be sent to which provider tier. The unpaid (free) Gemini tier
--   may use submitted content to improve Google products, so a project is eligible only with an explicit row written
--   by an operator (service role). The Edge Function also requires a local stack and an environment switch.
-- * ai_generations: every model request, its validated output, the evidence digest it was built from (staleness), token
--   usage and attempts. Doubles as the cache, the in-flight lock and the usage ledger for the daily limits.
-- * ai_conversations / ai_messages: bounded Copilot history, private to the user who asked.
-- * seo_ai_suggestions: page and content suggestions a user saved (editable, dismissible), in a structured form a
--   future integration can execute (action_type). Nothing here writes to a website.
-- * seo_tasks / seo_task_events: the Action Plan. Statuses are the CLAUDE.md task model; completion_source separates a
--   user's manual completion from a change applied by an integration. Transitions are defined in one place
--   (ai_internal.task_transition_allowed); every change appends an event.
-- All tables: forced RLS, no browser grant. Browsers reach them only through the seo-ai Edge Function, which checks
-- membership and role on the server and calls the service-role functions below.

create schema ai_internal;
revoke all on schema ai_internal from public, anon, authenticated;
grant usage on schema ai_internal to service_role;

-- ---------------------------------------------------------------------------
-- Provider authorization per project
-- ---------------------------------------------------------------------------

create table public.ai_project_authorizations (
  project_id uuid primary key,
  organization_id uuid not null,
  provider text not null check (provider in ('gemini')),
  tier text not null check (tier in ('unpaid', 'paid')),
  -- unpaid: local development with the owner's own demonstration data only.
  scope text not null check (scope in ('local_development')),
  authorized_by text not null check (length(btrim(authorized_by)) between 1 and 200),
  authorized_at timestamptz not null default now(),
  note text check (note is null or length(note) <= 500),
  foreign key (project_id, organization_id) references public.projects (id, organization_id) on delete cascade
);

-- Daily request limits (attempts sent to a provider in the last 24 hours). No row: 10 per project, 20 per organization.
create table public.ai_usage_limits (
  organization_id uuid primary key references public.organizations (id) on delete cascade,
  max_requests_per_project_day integer not null check (max_requests_per_project_day between 0 and 1000),
  max_requests_per_org_day integer not null check (max_requests_per_org_day between 0 and 5000),
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Generations (cache, in-flight lock, usage ledger)
-- ---------------------------------------------------------------------------

create table public.ai_generations (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null,
  organization_id uuid not null,
  kind text not null check (kind in ('summary', 'copilot', 'optimize', 'strategy', 'plan')),
  -- The page key (hex) for optimize, the conversation id for copilot, '' otherwise.
  subject_key text not null default '' check (length(subject_key) <= 100),
  input_hash bytea not null check (length(input_hash) = 32),
  evidence_digest bytea not null check (length(evidence_digest) = 32),
  evidence_as_of timestamptz,
  prompt_version text not null check (prompt_version ~ '^[a-z0-9.-]{1,40}$'),
  provider text not null check (provider ~ '^[a-z0-9-]{1,40}$'),
  model text not null check (model ~ '^[A-Za-z0-9._-]{1,80}$'),
  status text not null default 'pending' check (status in ('pending', 'succeeded', 'failed')),
  output jsonb check (output is null or (jsonb_typeof(output) = 'object' and octet_length(output::text) <= 200000)),
  sources jsonb not null default '[]' check (jsonb_typeof(sources) = 'array' and jsonb_array_length(sources) <= 200),
  rejected_items integer not null default 0 check (rejected_items >= 0),
  attempts integer not null default 1 check (attempts between 1 and 3),
  input_tokens integer check (input_tokens is null or input_tokens >= 0),
  output_tokens integer check (output_tokens is null or output_tokens >= 0),
  error_code text check (error_code is null or error_code ~ '^[A-Z0-9_]{1,64}$'),
  requested_by text not null check (length(btrim(requested_by)) between 1 and 200),
  created_at timestamptz not null default now(),
  finished_at timestamptz,
  check ((status = 'succeeded') = (output is not null)),
  foreign key (project_id, organization_id) references public.projects (id, organization_id) on delete cascade
);
-- One pending or succeeded generation per input: a repeated request reuses it (cache) or waits for it (in flight).
create unique index ai_generations_live_input on public.ai_generations (project_id, kind, subject_key, input_hash)
  where status in ('pending', 'succeeded');
create index ai_generations_usage_idx on public.ai_generations (organization_id, created_at);
create index ai_generations_latest_idx on public.ai_generations (project_id, kind, subject_key, created_at desc);

-- ---------------------------------------------------------------------------
-- Copilot history (private to its user)
-- ---------------------------------------------------------------------------

create table public.ai_conversations (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null,
  organization_id uuid not null,
  user_id text not null check (length(btrim(user_id)) between 1 and 200),
  title text not null check (length(title) between 1 and 200),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (project_id, organization_id) references public.projects (id, organization_id) on delete cascade
);
create index ai_conversations_user_idx on public.ai_conversations (project_id, user_id, updated_at desc);

create table public.ai_messages (
  id bigint generated always as identity primary key,
  conversation_id uuid not null references public.ai_conversations (id) on delete cascade,
  role text not null check (role in ('user', 'assistant')),
  content text not null check (length(content) between 1 and 4000),
  payload jsonb check (payload is null or (jsonb_typeof(payload) = 'object' and octet_length(payload::text) <= 60000)),
  generation_id uuid references public.ai_generations (id) on delete set null,
  created_at timestamptz not null default now()
);
create index ai_messages_conversation_idx on public.ai_messages (conversation_id, id);

-- ---------------------------------------------------------------------------
-- Saved suggestions (structured for a future integration; never executed here)
-- ---------------------------------------------------------------------------

create table public.seo_ai_suggestions (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null,
  organization_id uuid not null,
  generation_id uuid references public.ai_generations (id) on delete set null,
  kind text not null check (kind in ('seo_title', 'meta_description', 'h1', 'heading_outline', 'content_improvement', 'faq',
    'internal_link', 'cta', 'content_brief')),
  -- set_seo_title / set_meta_description: what the M6 WordPress engine could execute after its own approval flow.
  action_type text check (action_type is null or action_type in ('set_seo_title', 'set_meta_description')),
  page_key bytea check (page_key is null or length(page_key) = 32),
  page_display text check (page_display is null or length(page_display) <= 2048),
  current_value text check (current_value is null or length(current_value) <= 2000),
  proposed_value text not null check (length(proposed_value) between 1 and 8000),
  details jsonb not null default '{}' check (jsonb_typeof(details) = 'object' and octet_length(details::text) <= 30000),
  status text not null default 'saved' check (status in ('saved', 'dismissed')),
  edited boolean not null default false,
  created_by text not null check (length(btrim(created_by)) between 1 and 200),
  updated_by text not null check (length(btrim(updated_by)) between 1 and 200),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((action_type = 'set_seo_title') <= (kind = 'seo_title')),
  check ((action_type = 'set_meta_description') <= (kind = 'meta_description')),
  foreign key (project_id, organization_id) references public.projects (id, organization_id) on delete cascade
);
create index seo_ai_suggestions_project_idx on public.seo_ai_suggestions (project_id, status, updated_at desc);

-- ---------------------------------------------------------------------------
-- Action Plan tasks
-- ---------------------------------------------------------------------------

create table public.seo_tasks (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null,
  organization_id uuid not null,
  source text not null check (source in ('ai_plan', 'recommendation', 'suggestion', 'manual')),
  -- The recommendation or suggestion id, or the plan generation id; null for manual tasks.
  source_ref text check (source_ref is null or length(source_ref) <= 100),
  title text not null check (length(title) between 1 and 200),
  action text not null check (length(action) between 1 and 2000),
  rationale text check (rationale is null or length(rationale) <= 2000),
  evidence jsonb not null default '[]' check (jsonb_typeof(evidence) = 'array' and jsonb_array_length(evidence) <= 20),
  page_display text check (page_display is null or length(page_display) <= 2048),
  page_key bytea check (page_key is null or length(page_key) = 32),
  priority text not null check (priority in ('high', 'medium', 'low')),
  effort text check (effort is null or effort in ('low', 'medium', 'high')),
  horizon text not null default 'week' check (horizon in ('now', 'week', 'month')),
  dependencies text[] not null default '{}' check (cardinality(dependencies) <= 10),
  expected_outcome text check (expected_outcome is null or length(expected_outcome) <= 1000),
  verification_method text check (verification_method is null or length(verification_method) <= 1000),
  notes text check (notes is null or length(notes) <= 2000),
  status text not null default 'suggested' check (status in ('suggested', 'awaiting_approval', 'approved', 'in_progress', 'applied',
    'verified', 'failed', 'rejected', 'rolled_back')),
  -- manual: a person said it is done (never presented as verified); integration: an Asimply integration applied it.
  completion_source text check (completion_source is null or completion_source in ('manual', 'integration')),
  created_by text not null check (length(btrim(created_by)) between 1 and 200),
  updated_by text not null check (length(btrim(updated_by)) between 1 and 200),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  status_changed_at timestamptz not null default now(),
  check ((status in ('applied', 'verified')) = (completion_source is not null)),
  -- Only a change an integration applied can be verified by re-checking the live page.
  check (status <> 'verified' or completion_source = 'integration'),
  foreign key (project_id, organization_id) references public.projects (id, organization_id) on delete cascade
);
create index seo_tasks_project_idx on public.seo_tasks (project_id, status, updated_at desc);
-- At most one open task per recommendation, suggestion or plan item.
create unique index seo_tasks_open_source on public.seo_tasks (project_id, source, source_ref)
  where source_ref is not null and source in ('recommendation', 'suggestion', 'ai_plan') and status not in ('rejected');

-- Append-only: service_role may insert, never update or delete.
create table public.seo_task_events (
  id bigint generated always as identity primary key,
  task_id uuid not null references public.seo_tasks (id) on delete cascade,
  project_id uuid not null,
  organization_id uuid not null,
  event text not null check (event in ('created', 'status', 'edited')),
  from_status text,
  to_status text,
  completion_source text,
  actor text not null check (length(btrim(actor)) between 1 and 200),
  created_at timestamptz not null default now()
);
create index seo_task_events_task_idx on public.seo_task_events (task_id, id);

alter table public.ai_project_authorizations enable row level security;
alter table public.ai_project_authorizations force row level security;
alter table public.ai_usage_limits enable row level security;
alter table public.ai_usage_limits force row level security;
alter table public.ai_generations enable row level security;
alter table public.ai_generations force row level security;
alter table public.ai_conversations enable row level security;
alter table public.ai_conversations force row level security;
alter table public.ai_messages enable row level security;
alter table public.ai_messages force row level security;
alter table public.seo_ai_suggestions enable row level security;
alter table public.seo_ai_suggestions force row level security;
alter table public.seo_tasks enable row level security;
alter table public.seo_tasks force row level security;
alter table public.seo_task_events enable row level security;
alter table public.seo_task_events force row level security;
-- No policies: browser roles have neither grants nor policies. service_role bypasses RLS.

revoke all on table public.ai_project_authorizations, public.ai_usage_limits, public.ai_generations, public.ai_conversations,
  public.ai_messages, public.seo_ai_suggestions, public.seo_tasks, public.seo_task_events from public, anon, authenticated;
revoke all on sequence public.ai_messages_id_seq, public.seo_task_events_id_seq from public, anon, authenticated;
revoke update, delete, truncate on table public.seo_task_events from service_role;
