create table public.organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) >= 2),
  company_type text not null check (
    company_type in (
      'SMB',
      'Startup/SaaS',
      'Agency',
      'E-commerce',
      'Consultant/Professional services',
      'Local business/Clinic',
      'In-house team'
    )
  ),
  plan_id text not null default 'starter' check (
    plan_id in ('starter', 'growth', 'professional', 'agency')
  ),
  created_by uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

create table public.organization_members (
  organization_id uuid not null references public.organizations (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role text not null check (role in ('owner', 'admin', 'editor', 'viewer')),
  created_at timestamptz not null default now(),
  primary key (organization_id, user_id)
);

create index organization_members_user_id_idx
  on public.organization_members (user_id, organization_id);

create table public.projects (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  name text not null check (length(trim(name)) >= 2),
  domain text not null check (length(trim(domain)) > 0),
  normalized_url text not null,
  verification_status text not null default 'pending' check (
    verification_status in ('pending', 'verified', 'failed')
  ),
  verification_method text not null check (
    verification_method in ('dns_txt', 'html_meta', 'file_upload')
  ),
  verification_token text not null,
  verified_at timestamptz,
  last_crawl_at timestamptz,
  pages_analysed integer check (pages_analysed is null or pages_analysed >= 0),
  archived boolean not null default false,
  business_context jsonb check (
    business_context is null or (
      jsonb_typeof(business_context) = 'object'
      and business_context ?& array[
        'industry',
        'targetLocations',
        'productsServices',
        'competitorUrls',
        'targetAudience'
      ]
      and jsonb_typeof(business_context -> 'industry') = 'string'
      and jsonb_typeof(business_context -> 'targetLocations') = 'array'
      and jsonb_typeof(business_context -> 'productsServices') = 'array'
      and jsonb_typeof(business_context -> 'competitorUrls') = 'array'
      and jsonb_typeof(business_context -> 'targetAudience') = 'string'
    )
  ),
  created_at timestamptz not null default now()
);

create index projects_organization_created_at_idx
  on public.projects (organization_id, created_at desc);

alter table public.organizations enable row level security;
alter table public.organizations force row level security;
alter table public.organization_members enable row level security;
alter table public.organization_members force row level security;
alter table public.projects enable row level security;
alter table public.projects force row level security;

create policy "organization members can read their organizations"
  on public.organizations
  for select
  to authenticated
  using (
    created_by = (select auth.uid())
    or exists (
      select 1
      from public.organization_members as member
      where member.organization_id = organizations.id
        and member.user_id = (select auth.uid())
    )
  );

create policy "users can create organizations for themselves"
  on public.organizations
  for insert
  to authenticated
  with check (created_by = (select auth.uid()));

create policy "organization admins can update their organization"
  on public.organizations
  for update
  to authenticated
  using (
    exists (
      select 1
      from public.organization_members as member
      where member.organization_id = organizations.id
        and member.user_id = (select auth.uid())
        and member.role in ('owner', 'admin')
    )
  )
  with check (
    exists (
      select 1
      from public.organization_members as member
      where member.organization_id = organizations.id
        and member.user_id = (select auth.uid())
        and member.role in ('owner', 'admin')
    )
  );

create policy "users can read their own organization memberships"
  on public.organization_members
  for select
  to authenticated
  using (user_id = (select auth.uid()));

create policy "organization creators can add themselves as owner"
  on public.organization_members
  for insert
  to authenticated
  with check (
    user_id = (select auth.uid())
    and role = 'owner'
    and exists (
      select 1
      from public.organizations as organization
      where organization.id = organization_members.organization_id
        and organization.created_by = (select auth.uid())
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
        and member.user_id = (select auth.uid())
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
        and member.user_id = (select auth.uid())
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
        and member.user_id = (select auth.uid())
        and member.role in ('owner', 'admin', 'editor')
    )
  )
  with check (
    exists (
      select 1
      from public.organization_members as member
      where member.organization_id = projects.organization_id
        and member.user_id = (select auth.uid())
        and member.role in ('owner', 'admin', 'editor')
    )
  );

revoke all on public.organizations, public.organization_members, public.projects
  from public, anon, authenticated;

grant select on public.organizations, public.organization_members, public.projects
  to authenticated;
grant insert (name, company_type, created_by)
  on public.organizations to authenticated;
grant update (name) on public.organizations to authenticated;
grant insert (organization_id, user_id, role)
  on public.organization_members to authenticated;
grant insert (
  organization_id,
  name,
  domain,
  normalized_url,
  verification_method,
  verification_token
) on public.projects to authenticated;
grant update (archived, business_context)
  on public.projects to authenticated;

create function public.create_organization(p_name text, p_company_type text)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  created_organization_id uuid;
  current_user_id uuid := auth.uid();
begin
  if current_user_id is null then
    raise exception 'Authentication is required to create an organization'
      using errcode = '28000';
  end if;

  insert into public.organizations (name, company_type, created_by)
  values (trim(p_name), p_company_type, current_user_id)
  returning id into created_organization_id;

  insert into public.organization_members (organization_id, user_id, role)
  values (created_organization_id, current_user_id, 'owner');

  return created_organization_id;
end;
$$;

revoke all on function public.create_organization(text, text) from public, anon;
grant execute on function public.create_organization(text, text) to authenticated;