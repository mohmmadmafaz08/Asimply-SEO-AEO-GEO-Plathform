-- M5: selecting a Search Console property, atomically. When the property differs from the previous one, the
-- project's collected observations (and what was derived from them) are deleted first, so data from two properties
-- is never mixed. Service role only (the search-console Edge Function, after its role check and a live check that the
-- Google account can access the property).

create function public.seo_select_property(p_project_id uuid, p_property_url text, p_property_type text, p_permission_level text)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  connection_row public.gsc_connections%rowtype;
  changed boolean;
begin
  select * into connection_row from public.gsc_connections where project_id = p_project_id for update;
  if connection_row.id is null or connection_row.status not in ('authorized', 'active')
    or connection_row.refresh_token_ciphertext is null then
    raise exception 'Search Console is not authorized for this project' using errcode = 'SC002';
  end if;
  changed := connection_row.property_url is distinct from p_property_url;
  if changed and connection_row.property_url is not null then
    update public.gsc_sync_runs set status = 'failed', error_code = 'PROPERTY_CHANGED',
        error_message = 'The Search Console property was changed.', finished_at = now()
    where project_id = p_project_id and status in ('queued', 'running');
    delete from public.gsc_dimension_daily where project_id = p_project_id;
    delete from public.gsc_daily_totals where project_id = p_project_id;
    delete from public.gsc_fetched_days where project_id = p_project_id;
    delete from public.seo_keyword_intents where project_id = p_project_id;
    delete from public.seo_recommendations where project_id = p_project_id and 'search_console' = any (sources);
    delete from public.seo_insight_state where project_id = p_project_id;
  end if;
  update public.gsc_connections
  set status = 'active', property_url = p_property_url, property_type = p_property_type, permission_level = p_permission_level,
      property_selected_at = case when changed then now() else coalesce(property_selected_at, now()) end,
      last_error_code = null, last_error_at = null, updated_at = now()
  where id = connection_row.id;
  return jsonb_build_object('changed', changed, 'data_deleted', changed and connection_row.property_url is not null);
end;
$$;

revoke all on function public.seo_select_property(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.seo_select_property(uuid, text, text, text) to service_role;
