alter table public.organizations
  drop constraint if exists organizations_created_by_fkey;
alter table public.organization_members
  drop constraint if exists organization_members_user_id_fkey;

drop policy if exists "organization members can read their organizations"
  on public.organizations;
drop policy if exists "users can create organizations for themselves"
  on public.organizations;
drop policy if exists "organization admins can update their organization"
  on public.organizations;
drop policy if exists "users can read their own organization memberships"
  on public.organization_members;
drop policy if exists "organization creators can add themselves as owner"
  on public.organization_members;
drop policy if exists "organization members can read their projects"
  on public.projects;
drop policy if exists "organization editors can create projects"
  on public.projects;
drop policy if exists "organization editors can update projects"
  on public.projects;

alter table public.organizations
  alter column created_by type text using created_by::text;
alter table public.organization_members
  alter column user_id type text using user_id::text;

alter table public.organizations
  add constraint organizations_created_by_not_empty
  check (length(btrim(created_by)) > 0);
alter table public.organization_members
  add constraint organization_members_user_id_not_empty
  check (length(btrim(user_id)) > 0);

create policy "organization members can read their organizations"
  on public.organizations
  for select
  to authenticated
  using (
    created_by = (select auth.jwt() ->> 'sub')
    or exists (
      select 1
      from public.organization_members as member
      where member.organization_id = organizations.id
        and member.user_id = (select auth.jwt() ->> 'sub')
    )
  );

create policy "users can create organizations for themselves"
  on public.organizations
  for insert
  to authenticated
  with check (created_by = (select auth.jwt() ->> 'sub'));

create policy "organization admins can update their organization"
  on public.organizations
  for update
  to authenticated
  using (
    exists (
      select 1
      from public.organization_members as member
      where member.organization_id = organizations.id
        and member.user_id = (select auth.jwt() ->> 'sub')
        and member.role in ('owner', 'admin')
    )
  )
  with check (
    exists (
      select 1
      from public.organization_members as member
      where member.organization_id = organizations.id
        and member.user_id = (select auth.jwt() ->> 'sub')
        and member.role in ('owner', 'admin')
    )
  );

create policy "users can read their own organization memberships"
  on public.organization_members
  for select
  to authenticated
  using (user_id = (select auth.jwt() ->> 'sub'));

create policy "organization creators can add themselves as owner"
  on public.organization_members
  for insert
  to authenticated
  with check (
    user_id = (select auth.jwt() ->> 'sub')
    and role = 'owner'
    and exists (
      select 1
      from public.organizations as organization
      where organization.id = organization_members.organization_id
        and organization.created_by = (select auth.jwt() ->> 'sub')
    )
  );

create policy "organization members can read their projects"
  on public.projects
  for select
  to authenticated
  using (
    exists (
      select 1
      from public.organization_members as member
      where member.organization_id = projects.organization_id
        and member.user_id = (select auth.jwt() ->> 'sub')
    )
  );

create policy "organization editors can create projects"
  on public.projects
  for insert
  to authenticated
  with check (
    exists (
      select 1
      from public.organization_members as member
      where member.organization_id = projects.organization_id
        and member.user_id = (select auth.jwt() ->> 'sub')
        and member.role in ('owner', 'admin', 'editor')
    )
  );

create policy "organization editors can update projects"
  on public.projects
  for update
  to authenticated
  using (
    exists (
      select 1
      from public.organization_members as member
      where member.organization_id = projects.organization_id
        and member.user_id = (select auth.jwt() ->> 'sub')
        and member.role in ('owner', 'admin', 'editor')
    )
  )
  with check (
    exists (
      select 1
      from public.organization_members as member
      where member.organization_id = projects.organization_id
        and member.user_id = (select auth.jwt() ->> 'sub')
        and member.role in ('owner', 'admin', 'editor')
    )
  );

create or replace function public.create_organization(p_name text, p_company_type text)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  created_organization_id uuid;
  current_user_id text := auth.jwt() ->> 'sub';
begin
  if current_user_id is null or length(btrim(current_user_id)) = 0 then
    raise exception 'Authentication is required to create an organization'
      using errcode = '28000';
  end if;

  insert into public.organizations (name, company_type, created_by)
  values (btrim(p_name), p_company_type, current_user_id)
  returning id into created_organization_id;

  insert into public.organization_members (organization_id, user_id, role)
  values (created_organization_id, current_user_id, 'owner');

  return created_organization_id;
end;
$$;