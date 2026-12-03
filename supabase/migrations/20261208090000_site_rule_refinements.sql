-- M4.5c review follow-up: site-rule evidence and coverage.
--
-- * Sitemap truncation is persisted (analysis_runs.sitemap_truncated, record_crawl_discovery) and, with
--   the frontier URL limit, exposed to the site rules so orphan candidates are skipped when discovery
--   was bounded.
-- * Crawled pages of the run with an observed (website-attributed) availability problem are link
--   targets too, with every referring page (links.internal.to_unavailable_page; one observation).
-- * Findings record their origin (page rule or site rule). The summary shows page findings, site
--   findings stored, omitted by the 1,000-finding limit and detected (stored + omitted), without double
--   counting; the limit applies to site findings only.
--
-- The M4.5c functions are kept as app_private.*_v1 helpers and extended here, not copied.

alter table public.analysis_runs add column sitemap_truncated boolean not null default false;

alter table public.analysis_findings
  add column origin text not null default 'page_rule' check (origin in ('page_rule', 'site_rule'));

alter table public.analysis_run_summaries
  add column page_findings integer not null default 0 check (page_findings >= 0),
  add column site_findings_stored integer not null default 0 check (site_findings_stored >= 0),
  add column site_findings_omitted integer not null default 0 check (site_findings_omitted >= 0),
  add column site_findings_detected integer not null default 0 check (site_findings_detected >= 0),
  add column error_target_source_pages integer not null default 0 check (error_target_source_pages >= 0);

-- ---------------------------------------------------------------------------
-- Discovery: sitemap truncation
-- ---------------------------------------------------------------------------

drop function public.record_crawl_discovery(uuid, text, integer, integer);
create function public.record_crawl_discovery(
  p_run_id uuid, p_robots_status text, p_sitemap_urls_found integer, p_crawl_delay_ms integer,
  p_sitemap_truncated boolean default false
)
returns void
language plpgsql
set search_path = ''
as $$
begin
  perform app_private.lock_crawling_run(p_run_id, array['discovering']);
  update public.analysis_runs
  set robots_status = p_robots_status, sitemap_urls_found = p_sitemap_urls_found,
      sitemap_truncated = coalesce(p_sitemap_truncated, false), heartbeat_at = now()
  where id = p_run_id;
  update public.analysis_crawl_configs set crawl_delay_ms = p_crawl_delay_ms where run_id = p_run_id;
end;
$$;
revoke all on function public.record_crawl_discovery(uuid, text, integer, integer, boolean) from public, anon, authenticated;
grant execute on function public.record_crawl_discovery(uuid, text, integer, integer, boolean) to service_role;

-- ---------------------------------------------------------------------------
-- Site rule input: crawled error pages as link targets, discovery bounds
-- ---------------------------------------------------------------------------

alter function public.site_rule_input(uuid) rename to site_rule_input_v1;
alter function public.site_rule_input_v1(uuid) set schema app_private;

create function public.site_rule_input(p_run_id uuid)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  base jsonb;
  error_pages jsonb;
  run_row public.analysis_runs%rowtype;
begin
  base := app_private.site_rule_input_v1(p_run_id); -- locks the run (aggregating) and calculates inlinks
  select * into run_row from public.analysis_runs where id = p_run_id;
  with sources as (
    select distinct link.to_url_hash, link.page_id
    from public.analysis_page_links as link
    join public.analysis_pages as page on page.id = link.page_id and page.fetch_status = 'fetched'
    where link.run_id = p_run_id and link.is_internal and not link.is_fragment
  )
  select coalesce(jsonb_agg(jsonb_build_object('url', target.url, 'kind', 'page', 'check', null, 'page_id', target.id,
    'source_page_ids', (select coalesce(jsonb_agg(linked.page_id order by linked.page_id), '[]') from (
        select sources.page_id from sources where sources.to_url_hash = target.url_hash and sources.page_id <> target.id
        order by sources.page_id limit 300) as linked),
    'source_pages_total', (select count(*) from sources where sources.to_url_hash = target.url_hash and sources.page_id <> target.id))
    order by target.url), '[]')
  into error_pages
  from public.analysis_pages as target
  where target.run_id = p_run_id and target.url_hash is not null
    and exists (select 1 from public.analysis_findings as finding
                where finding.page_id = target.id and finding.attribution = 'website'
                  and finding.rule_id in ('availability.not_found', 'availability.server_error', 'availability.http_error',
                    'availability.access_restricted', 'availability.fetch_failed', 'availability.redirect_loop'))
    and exists (select 1 from sources where sources.to_url_hash = target.url_hash and sources.page_id <> target.id);
  return jsonb_set(jsonb_set(jsonb_set(base,
    '{link_targets}', (base -> 'link_targets') || error_pages),
    '{coverage,sitemap_truncated}', to_jsonb(run_row.sitemap_truncated)),
    '{coverage,frontier_limit_reached}', to_jsonb(
      (select count(*) from public.analysis_crawl_urls where run_id = p_run_id)
        >= (select max_frontier_urls from public.analysis_crawl_configs where run_id = p_run_id)));
end;
$$;

-- ---------------------------------------------------------------------------
-- Site findings: origin and totals
-- ---------------------------------------------------------------------------

alter function public.save_site_findings(uuid, jsonb, jsonb) rename to save_site_findings_v1;
alter function public.save_site_findings_v1(uuid, jsonb, jsonb) set schema app_private;

-- p_totals: {detected, stored, omitted} from the engine; stored must equal the findings sent and
-- detected = stored + omitted. Findings saved here are marked origin = site_rule.
create function public.save_site_findings(p_run_id uuid, p_findings jsonb, p_coverage jsonb, p_totals jsonb)
returns integer
language plpgsql
set search_path = ''
as $$
declare
  inserted integer;
begin
  if jsonb_typeof(p_totals) is distinct from 'object'
    or coalesce(jsonb_typeof(p_totals -> 'detected'), '') <> 'number' or coalesce(jsonb_typeof(p_totals -> 'stored'), '') <> 'number'
    or coalesce(jsonb_typeof(p_totals -> 'omitted'), '') <> 'number' or (p_totals ->> 'omitted')::integer < 0
    or (p_totals ->> 'stored')::integer is distinct from jsonb_array_length(p_findings)
    or (p_totals ->> 'detected')::integer <> (p_totals ->> 'stored')::integer + (p_totals ->> 'omitted')::integer then
    raise exception 'Site finding totals must satisfy detected = stored + omitted, with stored = findings sent' using errcode = '22023';
  end if;
  inserted := app_private.save_site_findings_v1(p_run_id, p_findings, p_coverage);
  update public.analysis_findings as finding
  set origin = 'site_rule'
  from jsonb_array_elements(p_findings) as item
  where finding.run_id = p_run_id and finding.origin <> 'site_rule' and finding.rule_id = item ->> 'rule_id'
    and finding.subject = item ->> 'subject' and finding.page_id is not distinct from (item ->> 'page_id')::uuid;
  update public.analysis_run_summaries set site_findings_omitted = (p_totals ->> 'omitted')::integer where run_id = p_run_id;
  return inserted;
end;
$$;

-- ---------------------------------------------------------------------------
-- Summary: page and site findings apart
-- ---------------------------------------------------------------------------

alter function public.write_run_summary(uuid) rename to write_run_summary_v1;
alter function public.write_run_summary_v1(uuid) set schema app_private;

create function public.write_run_summary(p_run_id uuid)
returns void
language plpgsql
set search_path = ''
as $$
begin
  perform app_private.write_run_summary_v1(p_run_id); -- locks the run (aggregating)
  update public.analysis_run_summaries as summary
  set page_findings = counted.page_findings,
      site_findings_stored = counted.site_findings,
      site_findings_detected = counted.site_findings + summary.site_findings_omitted,
      error_target_source_pages = counted.error_sources
  from (
    select
      count(*) filter (where origin = 'page_rule' and attribution = 'website') as page_findings,
      count(*) filter (where origin = 'site_rule') as site_findings,
      (select count(distinct affected.page_id) from public.analysis_finding_pages as affected
        join public.analysis_findings as finding on finding.id = affected.finding_id
        where finding.run_id = p_run_id and finding.rule_id = 'links.internal.to_unavailable_page') as error_sources
    from public.analysis_findings where run_id = p_run_id
  ) as counted
  where summary.run_id = p_run_id;
end;
$$;

revoke all on function public.site_rule_input(uuid) from public, anon, authenticated;
revoke all on function public.save_site_findings(uuid, jsonb, jsonb, jsonb) from public, anon, authenticated;
revoke all on function public.write_run_summary(uuid) from public, anon, authenticated;
grant execute on function public.site_rule_input(uuid) to service_role;
grant execute on function public.save_site_findings(uuid, jsonb, jsonb, jsonb) to service_role;
grant execute on function public.write_run_summary(uuid) to service_role;
