-- Fix for 20261224090000: impact_audit named a column "found", which is also a PL/pgSQL variable, so it failed as soon
-- as two comparable audits existed. Same logic, signature and grants; only the column is renamed.
create or replace function seo_internal.impact_audit(p_project_id uuid, p_rollout_start date)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  starts timestamptz := p_rollout_start::timestamp at time zone 'America/Los_Angeles';
  latest public.analysis_runs%rowtype;
  earlier public.analysis_runs%rowtype;
  compared jsonb;
begin
  select run.* into latest from public.analysis_runs as run
  where run.id = seo_internal.latest_run(p_project_id);
  if latest.id is not null and latest.finished_at >= starts then
    select run.* into earlier from public.analysis_runs as run
    where run.project_id = p_project_id and run.status = 'succeeded' and run.scope = latest.scope and run.finished_at < starts
    order by run.finished_at desc limit 1;
  end if;
  if earlier.id is not null then
    compared := public.audit_compare(p_project_id, earlier.id, latest.id, '{"class": ["new"], "source": "website"}', null, 25, 'severity');
  end if;
  return jsonb_build_object(
    'latest', case when latest.id is not null then jsonb_build_object('run_id', latest.id, 'finished_at', latest.finished_at, 'scope', latest.scope) end,
    'before', case when earlier.id is not null then jsonb_build_object('run_id', earlier.id, 'finished_at', earlier.finished_at, 'scope', earlier.scope) end,
    'new_total', case when compared ->> 'status' = 'ok' then (compared ->> 'total')::integer end,
    'not_comparable', case when compared ->> 'status' = 'ok' then coalesce((compared #>> '{counts,matched_by_class,not_comparable_new}')::integer, 0) end,
    'new_findings', case when compared ->> 'status' = 'ok' then coalesce((
      select jsonb_agg(jsonb_build_object('id', entry.item ->> 'finding_id', 'fingerprint', entry.item ->> 'fingerprint', 'run_id', latest.id,
          'rule_id', entry.item ->> 'rule_id', 'severity', entry.item ->> 'severity', 'category', entry.item ->> 'category',
          'title', entry.item ->> 'title', 'page', page.url_display, 'page_key', encode(page.url_key_hash, 'hex')) order by entry.n)
      from jsonb_array_elements(compared -> 'items') with ordinality as entry(item, n)
      left join public.analysis_pages as page on page.id = (entry.item ->> 'page_id')::uuid), '[]') end);
end;
$$;