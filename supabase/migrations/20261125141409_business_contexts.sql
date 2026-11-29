create table public.business_contexts (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null unique references public.projects (id) on delete cascade,
  industry text not null,
  target_locations text[] not null,
  products_services text[] not null,
  target_audience text not null,
  competitor_urls text[] not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint business_contexts_industry_not_empty
    check (length(btrim(industry)) > 0),
  constraint business_contexts_target_locations_not_empty
    check (cardinality(target_locations) > 0),
  constraint business_contexts_products_services_not_empty
    check (cardinality(products_services) > 0),
  constraint business_contexts_target_audience_not_empty
    check (length(btrim(target_audience)) > 0),
  constraint business_contexts_competitor_urls_limit
    check (cardinality(competitor_urls) <= 5)
);

insert into public.business_contexts (
  project_id,
  industry,
  target_locations,
  products_services,
  target_audience,
  competitor_urls
)
select
  project.id,
  project.business_context ->> 'industry',
  array(select jsonb_array_elements_text(project.business_context -> 'targetLocations')),
  array(select jsonb_array_elements_text(project.business_context -> 'productsServices')),
  project.business_context ->> 'targetAudience',
  array(select jsonb_array_elements_text(project.business_context -> 'competitorUrls'))
from public.projects as project
where project.business_context is not null;

alter table public.business_contexts enable row level security;
alter table public.business_contexts force row level security;

create policy "organization members can read project business context"
  on public.business_contexts
  for select
  to authenticated
  using (
    exists (
      select 1
      from public.projects as project
      join public.organization_members as member
        on member.organization_id = project.organization_id
      where project.id = business_contexts.project_id
        and member.user_id = (select auth.jwt() ->> 'sub')
    )
  );

create policy "organization editors can create project business context"
  on public.business_contexts
  for insert
  to authenticated
  with check (
    exists (
      select 1
      from public.projects as project
      join public.organization_members as member
        on member.organization_id = project.organization_id
      where project.id = business_contexts.project_id
        and member.user_id = (select auth.jwt() ->> 'sub')
        and member.role in ('owner', 'admin', 'editor')
    )
  );

create policy "organization editors can update project business context"
  on public.business_contexts
  for update
  to authenticated
  using (
    exists (
      select 1
      from public.projects as project
      join public.organization_members as member
        on member.organization_id = project.organization_id
      where project.id = business_contexts.project_id
        and member.user_id = (select auth.jwt() ->> 'sub')
        and member.role in ('owner', 'admin', 'editor')
    )
  )
  with check (
    exists (
      select 1
      from public.projects as project
      join public.organization_members as member
        on member.organization_id = project.organization_id
      where project.id = business_contexts.project_id
        and member.user_id = (select auth.jwt() ->> 'sub')
        and member.role in ('owner', 'admin', 'editor')
    )
  );

create or replace function app_private.set_business_context_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := clock_timestamp();
  return new;
end;
$$;

revoke all on function app_private.set_business_context_updated_at()
  from public, anon, authenticated, service_role;

create trigger set_business_context_updated_at
  before update on public.business_contexts
  for each row
  execute function app_private.set_business_context_updated_at();

revoke all on public.business_contexts
  from public, anon, authenticated;

grant select on public.business_contexts to authenticated;
grant insert (
  project_id,
  industry,
  target_locations,
  products_services,
  target_audience,
  competitor_urls
) on public.business_contexts to authenticated;
grant update (
  industry,
  target_locations,
  products_services,
  target_audience,
  competitor_urls
) on public.business_contexts to authenticated;