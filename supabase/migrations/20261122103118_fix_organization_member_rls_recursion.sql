create schema if not exists app_private;
revoke all on schema app_private from public, anon;
grant usage on schema app_private to authenticated;

create or replace function app_private.is_organization_creator(
  p_organization_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select nullif(btrim((select auth.jwt() ->> 'sub')), '') is not null
    and exists (
      select 1
      from public.organizations as organization
      where organization.id = p_organization_id
        and organization.created_by =
          nullif(btrim((select auth.jwt() ->> 'sub')), '')
    );
$$;

revoke all on function app_private.is_organization_creator(uuid)
  from public, anon, authenticated, service_role;
grant execute on function app_private.is_organization_creator(uuid)
  to authenticated;

drop policy if exists "organization creators can add themselves as owner"
  on public.organization_members;

create policy "organization creators can add themselves as owner"
  on public.organization_members
  for insert
  to authenticated
  with check (
    user_id = (select auth.jwt() ->> 'sub')
    and role = 'owner'
    and app_private.is_organization_creator(organization_id)
  );