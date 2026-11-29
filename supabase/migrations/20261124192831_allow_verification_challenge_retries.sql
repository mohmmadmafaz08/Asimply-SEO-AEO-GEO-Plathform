drop index public.site_verifications_active_project_idx;

create unique index site_verifications_active_project_idx
  on public.site_verifications (project_id)
  where status = 'pending';