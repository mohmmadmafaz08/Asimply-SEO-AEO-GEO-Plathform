-- A verify-site request can load challenge A, and while it fetches the website the user
-- can generate challenge B (which marks A as superseded). complete_verification used to
-- accept A anyway. It now rejects any challenge that is no longer the project's current
-- one (SQLSTATE AS001), and returns the stored result for an already verified challenge
-- so repeated requests are idempotent. Everything else is unchanged from
-- 20261124184817_website_ownership_verification.sql.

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

  if challenge_row.status = 'verified' then
    return jsonb_build_object(
      'project_id', p_project_id,
      'verification_id', p_verification_id,
      'status', 'verified',
      'verified_at', challenge_row.verified_at
    );
  end if;

  -- The projects row lock above serializes this check with create_verification_challenge.
  if (
    challenge_row.status = 'failed'
    and challenge_row.last_error = 'Superseded by a newly created challenge'
  ) or exists (
    select 1
    from public.site_verifications as other
    where other.project_id = p_project_id
      and other.id <> p_verification_id
      and other.status = 'pending'
  ) then
    raise exception 'Verification challenge was superseded by a newer challenge'
      using errcode = 'AS001';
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

revoke all on function app_private.complete_verification(uuid, uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function app_private.complete_verification(uuid, uuid, text)
  to service_role;
