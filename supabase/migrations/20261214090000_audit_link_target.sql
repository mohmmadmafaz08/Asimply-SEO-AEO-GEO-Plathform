-- M4.7e: one checked internal link target by id, for the Links tab's target panel (deep-linkable as ?target=<id>).
-- Same projection as an audit_link_targets item: masked display URLs only (url_display, final_url_display), the
-- outcome, error code, status, request and observation counts and the number of fetched pages linking to it.
-- Security invoker under RLS (a member reads only their organization's runs), explicit grants (ADR 0005).

create function public.audit_link_target(p_project_id uuid, p_run_id uuid, p_check_id bigint)
returns jsonb
language plpgsql
stable
set search_path = ''
set plan_cache_mode = force_custom_plan
as $$
declare
  run_row public.analysis_runs%rowtype;
  item jsonb;
begin
  select * into run_row from public.analysis_runs where id = p_run_id and project_id = p_project_id;
  if run_row.id is null then
    return jsonb_build_object('status', 'not_found');
  end if;
  select jsonb_build_object('id', checked.id, 'url', checked.url_display, 'state', checked.state, 'outcome', checked.outcome,
      'error_code', checked.error_code, 'http_status', checked.http_status, 'final_url', checked.final_url_display,
      'broken_via_redirect', checked.broken_via_redirect, 'requests', checked.requests, 'observations', checked.observation_count,
      'referring_pages', (select count(distinct link.page_id) from public.analysis_page_links as link
        join public.analysis_pages as page on page.id = link.page_id and page.fetch_status = 'fetched'
        where link.run_id = p_run_id and link.to_url_hash = checked.url_hash))
    into item
  from public.analysis_url_checks as checked
  where checked.run_id = p_run_id and checked.id = p_check_id;
  if item is null then
    return jsonb_build_object('status', 'not_found');
  end if;
  return jsonb_build_object('status', 'ok', 'snapshot', audit_internal.snapshot(run_row), 'target', item);
end;
$$;

revoke all on function public.audit_link_target(uuid, uuid, bigint) from public, anon, authenticated;
grant execute on function public.audit_link_target(uuid, uuid, bigint) to authenticated, service_role;
