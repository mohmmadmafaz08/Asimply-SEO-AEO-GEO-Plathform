create table public.site_verifications (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects (id) on delete cascade,
  method text not null check (method in ('dns_txt', 'html_meta', 'file_upload')),
  token text not null check (length(token) >= 32),
  status text not null default 'pending' check (status in ('pending', 'failed', 'verified')),
  attempts integer not null default 0 check (attempts >= 0),
  last_error text,
  last_checked_at timestamptz,
  verified_at timestamptz,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create unique index site_verifications_active_project_idx
  on public.site_verifications (project_id)
  where status in ('pending', 'failed');
create index site_verifications_project_created_at_idx
  on public.site_verifications (project_id, created_at desc);

create table public.verification_audit_log (
  id bigint generated always as identity primary key,
  project_id uuid not null references public.projects (id) on delete cascade,
  organization_id uuid not null references public.organizations (id) on delete cascade,
  action text not null check (action in (
    'verification_created',
    'verification_failed',
    'verification_succeeded',
    'verification_expired'
  )),
  actor_user_id text not null,
  verification_id uuid references public.site_verifications (id) on delete set null,
  details jsonb not null default '{}'::jsonb
    check (jsonb_typeof(details) = 'object'),
  created_at timestamptz not null default now()
);

create index verification_audit_log_project_created_at_idx
  on public.verification_audit_log (project_id, created_at desc);

alter table public.site_verifications enable row level security;
alter table public.site_verifications force row level security;
alter table public.verification_audit_log enable row level security;
alter table public.verification_audit_log force row level security;

create policy "organization members can read project verification challenges"
  on public.site_verifications
  for select
  to authenticated
  using (
    exists (
      select 1
      from public.projects as project
      join public.organization_members as member
        on member.organization_id = project.organization_id
      where project.id = site_verifications.project_id
        and member.user_id = (select auth.jwt() ->> 'sub')
    )
  );

create policy "organization members can read verification audit"
  on public.verification_audit_log
  for select
  to authenticated
  using (
    exists (
      select 1
      from public.organization_members as member
      where member.organization_id = verification_audit_log.organization_id
        and member.user_id = (select auth.jwt() ->> 'sub')
    )
  );

alter table public.projects
  alter column verification_token set default '',
  alter column verification_token drop not null;

revoke all on public.site_verifications, public.verification_audit_log
  from public, anon, authenticated;

grant select (
  id,
  project_id,
  method,
  status,
  attempts,
  last_error,
  last_checked_at,
  verified_at,
  expires_at,
  created_at
) on public.site_verifications to authenticated;

grant select (
  id,
  project_id,
  organization_id,
  action,
  actor_user_id,
  verification_id,
  details,
  created_at
) on public.verification_audit_log to authenticated;

revoke select (verification_token) on public.projects
  from public, anon, authenticated;

revoke insert (verification_token) on public.projects
  from authenticated;
revoke update (verification_status, verification_method, verification_token, verified_at)
  on public.projects
  from authenticated;

create or replace function app_private.create_verification_challenge(
  p_project_id uuid,
  p_actor_user_id text,
  p_method text,
  p_token text,
  p_expires_at timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  project_row public.projects%rowtype;
  challenge_row public.site_verifications%rowtype;
begin
  if p_actor_user_id is null or length(btrim(p_actor_user_id)) = 0 then
    raise exception 'Authentication is required'
      using errcode = '28000';
  end if;

  select *
  into project_row
  from public.projects
  where id = p_project_id
  for update;

  if project_row.id is null then
    raise exception 'Project not found'
      using errcode = 'P0002';
  end if;

  if not exists (
    select 1
    from public.organization_members as member
    where member.organization_id = project_row.organization_id
      and member.user_id = p_actor_user_id
      and member.role in ('owner', 'admin')
  ) then
    raise exception 'Only organization owners and admins can initiate verification'
      using errcode = '42501';
  end if;

  if p_method not in ('dns_txt', 'html_meta', 'file_upload') then
    raise exception 'Invalid verification method';
  end if;

  if p_token is null or length(p_token) < 32 or p_expires_at <= clock_timestamp() then
    raise exception 'Invalid verification challenge';
  end if;

  update public.site_verifications
  set status = 'failed',
      last_error = 'Superseded by a newly created challenge',
      last_checked_at = clock_timestamp()
  where project_id = p_project_id
    and status in ('pending', 'failed');

  insert into public.site_verifications (
    project_id,
    method,
    token,
    status,
    expires_at
  )
  values (
    p_project_id,
    p_method,
    p_token,
    'pending',
    p_expires_at
  )
  returning * into challenge_row;

  update public.projects
  set verification_status = 'pending',
      verification_method = p_method,
      verification_token = p_token,
      verified_at = null
  where id = p_project_id;

  insert into public.verification_audit_log (
    project_id,
    organization_id,
    action,
    actor_user_id,
    verification_id,
    details
  )
  values (
    p_project_id,
    project_row.organization_id,
    'verification_created',
    p_actor_user_id,
    challenge_row.id,
    jsonb_build_object('method', p_method)
  );

  return jsonb_build_object(
    'id', challenge_row.id,
    'project_id', challenge_row.project_id,
    'method', challenge_row.method,
    'token', challenge_row.token,
    'status', challenge_row.status,
    'attempts', challenge_row.attempts,
    'expires_at', challenge_row.expires_at,
    'created_at', challenge_row.created_at
  );
end;
$$;

create or replace function app_private.record_verification_failure(
  p_project_id uuid,
  p_verification_id uuid,
  p_actor_user_id text,
  p_last_error text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  project_row public.projects%rowtype;
begin
  select *
  into project_row
  from public.projects
  where id = p_project_id
  for update;

  if project_row.id is null then
    raise exception 'Project not found'
      using errcode = 'P0002';
  end if;

  if not exists (
    select 1
    from public.organization_members as member
    where member.organization_id = project_row.organization_id
      and member.user_id = p_actor_user_id
      and member.role in ('owner', 'admin')
  ) then
    raise exception 'Only organization owners and admins can verify websites'
      using errcode = '42501';
  end if;

  update public.site_verifications
  set status = 'failed',
      attempts = attempts + 1,
      last_error = left(coalesce(p_last_error, 'Verification failed'), 500),
      last_checked_at = clock_timestamp()
  where id = p_verification_id
    and project_id = p_project_id
    and status <> 'verified';

  update public.projects
  set verification_status = 'failed'
  where id = p_project_id;

  insert into public.verification_audit_log (
    project_id,
    organization_id,
    action,
    actor_user_id,
    verification_id,
    details
  )
  values (
    p_project_id,
    project_row.organization_id,
    'verification_failed',
    p_actor_user_id,
    p_verification_id,
    jsonb_build_object('error', left(coalesce(p_last_error, 'Verification failed'), 500))
  );
end;
$$;

create or replace function app_private.complete_verification(
  p_project_id uuid,
  p_verification_id uuid,
  p_actor_user_id text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  project_row public.projects%rowtype;
  challenge_row public.site_verifications%rowtype;
  verified_time timestamptz := clock_timestamp();
begin
  select *
  into project_row
  from public.projects
  where id = p_project_id
  for update;

  if project_row.id is null then
    raise exception 'Project not found'
      using errcode = 'P0002';
  end if;

  if not exists (
    select 1
    from public.organization_members as member
    where member.organization_id = project_row.organization_id
      and member.user_id = p_actor_user_id
      and member.role in ('owner', 'admin')
  ) then
    raise exception 'Only organization owners and admins can verify websites'
      using errcode = '42501';
  end if;

  select *
  into challenge_row
  from public.site_verifications
  where id = p_verification_id
    and project_id = p_project_id
  for update;

  if challenge_row.id is null then
    raise exception 'Verification challenge not found'
      using errcode = 'P0002';
  end if;

  if challenge_row.expires_at <= verified_time then
    update public.site_verifications
    set status = 'failed',
        last_error = 'Verification challenge expired',
        last_checked_at = verified_time
    where id = p_verification_id;

    update public.projects
    set verification_status = 'failed'
    where id = p_project_id;

    insert into public.verification_audit_log (
      project_id,
      organization_id,
      action,
      actor_user_id,
      verification_id,
      details
    )
    values (
      p_project_id,
      project_row.organization_id,
      'verification_expired',
      p_actor_user_id,
      p_verification_id,
      '{}'::jsonb
    );

    raise exception 'Verification challenge expired'
      using errcode = 'P0002';
  end if;

  update public.site_verifications
  set status = 'verified',
      attempts = attempts + 1,
      last_error = null,
      last_checked_at = verified_time,
      verified_at = verified_time
  where id = p_verification_id;

  update public.projects
  set verification_status = 'verified',
      verification_method = challenge_row.method,
      verification_token = challenge_row.token,
      verified_at = verified_time
  where id = p_project_id;

  insert into public.verification_audit_log (
    project_id,
    organization_id,
    action,
    actor_user_id,
    verification_id,
    details
  )
  values (
    p_project_id,
    project_row.organization_id,
    'verification_succeeded',
    p_actor_user_id,
    p_verification_id,
    jsonb_build_object('method', challenge_row.method)
  );

  return jsonb_build_object(
    'project_id', p_project_id,
    'verification_id', p_verification_id,
    'status', 'verified',
    'verified_at', verified_time
  );
end;
$$;

revoke all on function app_private.create_verification_challenge(uuid, text, text, text, timestamptz)
  from public, anon, authenticated, service_role;
revoke all on function app_private.record_verification_failure(uuid, uuid, text, text)
  from public, anon, authenticated, service_role;
revoke all on function app_private.complete_verification(uuid, uuid, text)
  from public, anon, authenticated, service_role;

grant execute on function app_private.create_verification_challenge(uuid, text, text, text, timestamptz)
  to service_role;
grant execute on function app_private.record_verification_failure(uuid, uuid, text, text)
  to service_role;
grant execute on function app_private.complete_verification(uuid, uuid, text)
  to service_role;

create or replace function app_private.protect_project_verification_columns()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user not in ('postgres', 'service_role')
    and (
      new.verification_status is distinct from old.verification_status
      or new.verification_method is distinct from old.verification_method
      or new.verification_token is distinct from old.verification_token
      or new.verified_at is distinct from old.verified_at
    )
  then
    raise exception 'Direct project verification status updates are not allowed'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke all on function app_private.protect_project_verification_columns()
  from public, anon, authenticated, service_role;

drop trigger if exists protect_project_verification_columns on public.projects;
create trigger protect_project_verification_columns
  before update on public.projects
  for each row
  execute function app_private.protect_project_verification_columns();

create or replace function public.create_verification_challenge(
  p_project_id uuid,
  p_actor_user_id text,
  p_method text,
  p_token text,
  p_expires_at timestamptz
)
returns jsonb
language sql
security invoker
set search_path = ''
as $$
  select app_private.create_verification_challenge(
    p_project_id,
    p_actor_user_id,
    p_method,
    p_token,
    p_expires_at
  );
$$;

create or replace function public.record_verification_failure(
  p_project_id uuid,
  p_verification_id uuid,
  p_actor_user_id text,
  p_last_error text
)
returns void
language sql
security invoker
set search_path = ''
as $$
  select app_private.record_verification_failure(
    p_project_id,
    p_verification_id,
    p_actor_user_id,
    p_last_error
  );
$$;

create or replace function public.complete_verification(
  p_project_id uuid,
  p_verification_id uuid,
  p_actor_user_id text
)
returns jsonb
language sql
security invoker
set search_path = ''
as $$
  select app_private.complete_verification(
    p_project_id,
    p_verification_id,
    p_actor_user_id
  );
$$;

revoke all on function public.create_verification_challenge(uuid, text, text, text, timestamptz)
  from public, anon, authenticated;
revoke all on function public.record_verification_failure(uuid, uuid, text, text)
  from public, anon, authenticated;
revoke all on function public.complete_verification(uuid, uuid, text)
  from public, anon, authenticated;

grant execute on function public.create_verification_challenge(uuid, text, text, text, timestamptz)
  to service_role;
grant execute on function public.record_verification_failure(uuid, uuid, text, text)
  to service_role;
grant execute on function public.complete_verification(uuid, uuid, text)
  to service_role;