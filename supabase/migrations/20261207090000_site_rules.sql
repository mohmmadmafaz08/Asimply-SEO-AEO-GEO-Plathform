-- M4.5c: site-wide audit rules and aggregation, plus the final M4.5b crawl-delay safeguard.
--
-- * begin_link_request: an authorization reserves a 1 s send window (the worker refuses to write a
--   request later than that). No other request is authorized before the last authorization's window
--   plus the crawl delay, or the end of the last observation plus the crawl delay, has passed. A check
--   no longer held under the key answers 'lost' (a duplicate execution finished it) instead of an error.
-- * site_rule_input: one bounded snapshot of the run for the site rule engine (pages, link checks,
--   linked targets with their source pages, frontier coverage). No network access is involved.
-- * save_site_findings: stores site-rule findings and their affected pages in one transaction, once
--   (retries add nothing), plus per-rule coverage on the run summary.
-- * write_run_summary: findings by rule, duplicate groups, broken-link source pages, redirected
--   targets, crawl limitations and usage (Firecrawl and own HTTP requests) kept apart.

alter table public.analysis_crawl_configs add column link_last_grant_at timestamptz;

alter table public.analysis_run_summaries
  add column site_rule_coverage jsonb not null default '{}' check (jsonb_typeof(site_rule_coverage) = 'object'),
  add column findings_by_rule jsonb not null default '{}' check (jsonb_typeof(findings_by_rule) = 'object'),
  add column broken_link_source_pages integer not null default 0 check (broken_link_source_pages >= 0),
  add column redirected_links integer not null default 0 check (redirected_links >= 0),
  add column crawl_limitations jsonb not null default '{}' check (jsonb_typeof(crawl_limitations) = 'object'),
  add column usage jsonb not null default '{}' check (jsonb_typeof(usage) = 'object');

-- ---------------------------------------------------------------------------
-- Crawl delay: authorization windows
-- ---------------------------------------------------------------------------

create or replace function public.begin_link_request(p_run_id uuid, p_check_id bigint, p_lease_key text)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  held public.analysis_url_checks%rowtype;
  config public.analysis_crawl_configs%rowtype;
  used integer;
  remaining_ms numeric;
begin
  perform app_private.lock_crawling_run(p_run_id, array['verifying_links']);
  select * into held from public.analysis_url_checks
  where id = p_check_id and run_id = p_run_id and state = 'leased' and lease_key = p_lease_key;
  if held.id is null then
    return jsonb_build_object('kind', 'lost');
  end if;
  if exists (select 1 from public.analysis_url_checks where run_id = p_run_id and outcome = 'rate_limited') then
    return jsonb_build_object('kind', 'stopped');
  end if;
  select * into config from public.analysis_crawl_configs where run_id = p_run_id;
  -- greatest() ignores nulls: with no earlier request there is nothing to wait for.
  remaining_ms := extract(epoch from (greatest(config.link_last_grant_at + interval '1 second', config.link_last_request_at)
    + make_interval(secs => config.crawl_delay_ms / 1000.0) - clock_timestamp())) * 1000;
  if remaining_ms > 0 then
    return jsonb_build_object('kind', 'wait', 'wait_ms', least(60000, greatest(1, ceil(remaining_ms)))::integer);
  end if;
  select coalesce(sum(requests), 0) into used from public.analysis_url_checks where run_id = p_run_id;
  if held.requests >= 20 or used >= coalesce(config.link_request_limit, 600) then
    return jsonb_build_object('kind', 'budget');
  end if;
  update public.analysis_url_checks set requests = requests + 1 where id = p_check_id;
  update public.analysis_crawl_configs set link_last_grant_at = clock_timestamp() where run_id = p_run_id;
  return jsonb_build_object('kind', 'send');
end;
$$;

-- ---------------------------------------------------------------------------
-- Site rule input
-- ---------------------------------------------------------------------------

create or replace function public.site_rule_input(p_run_id uuid)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  result jsonb;
begin
  perform app_private.lock_crawling_run(p_run_id, array['aggregating']);
  perform app_private.calculate_internal_inlinks(p_run_id);
  with sources as (
    select distinct link.to_url_hash, link.page_id
    from public.analysis_page_links as link
    join public.analysis_pages as page on page.id = link.page_id and page.fetch_status = 'fetched'
    where link.run_id = p_run_id and link.is_internal and not link.is_fragment
  ), robots as (
    select crawl.url, crawl.url_hash from public.analysis_crawl_urls as crawl
    where crawl.run_id = p_run_id and crawl.skip_reason = 'robots'
    union
    select checked.url, checked.url_hash from public.analysis_url_checks as checked
    where checked.run_id = p_run_id and checked.outcome = 'robots_blocked'
  ), targets as (
    select checked.url, checked.url_hash, 'check' as kind, jsonb_build_object('url', checked.url, 'outcome', checked.outcome,
      'error_code', checked.error_code, 'http_status', checked.http_status, 'final_url', checked.final_url,
      'broken_via_redirect', checked.broken_via_redirect) as check_row
    from public.analysis_url_checks as checked
    where checked.run_id = p_run_id and checked.outcome is distinct from 'robots_blocked'
    union all
    (select robots.url, robots.url_hash, 'robots', null::jsonb from robots order by robots.url limit 500)
  )
  select jsonb_build_object(
    'seed_url', (select crawl.url from public.analysis_crawl_urls as crawl where crawl.run_id = p_run_id and crawl.source = 'seed' limit 1),
    'pages', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', page.id, 'url', page.url, 'normalized_url', coalesce(page.normalized_url, page.url),
        'fetch_status', coalesce(page.fetch_status, 'fetched'), 'http_status', page.http_status,
        'source', coalesce(page.source, 'link'), 'depth', coalesce(page.depth, 0), 'in_sitemap', coalesce(crawl.in_sitemap, false),
        'inlinks', page.inlinks_internal, 'title', page.title, 'meta_description', page.meta_description,
        'canonical_url', page.canonical_url, 'canonical_kind', page.canonical_kind, 'indexability', page.indexability,
        'hreflang', page.hreflang, 'hreflang_invalid', coalesce((page.content_stats ->> 'hreflang_invalid')::integer, 0),
        'content_hash', encode(page.content_hash, 'hex'), 'simhash', page.simhash::text, 'word_count', page.word_count,
        'extractor_version', page.content_stats ->> 'extractor_version', 'word_count_source', page.content_stats ->> 'word_count_source',
        'truncated_fields', coalesce(page.content_stats -> 'truncated_fields', '[]'), 'signal_status', coalesce(page.signal_status, '{}'),
        'unavailable', (select finding.rule_id from public.analysis_findings as finding
                        where finding.page_id = page.id and finding.attribution = 'website'
                          and finding.rule_id in ('availability.not_found', 'availability.server_error', 'availability.http_error',
                            'availability.access_restricted', 'availability.fetch_failed', 'availability.redirect_loop')
                        order by finding.rule_id limit 1)
      ) order by coalesce(page.normalized_url, page.url))
      from public.analysis_pages as page
      left join public.analysis_crawl_urls as crawl on crawl.run_id = page.run_id and crawl.url_hash = page.url_hash
      where page.run_id = p_run_id), '[]'),
    'checks', coalesce((
      select jsonb_agg(jsonb_build_object('url', checked.url, 'outcome', checked.outcome, 'error_code', checked.error_code,
        'http_status', checked.http_status, 'final_url', checked.final_url, 'broken_via_redirect', checked.broken_via_redirect)
        order by checked.id)
      from public.analysis_url_checks as checked where checked.run_id = p_run_id), '[]'),
    'link_targets', coalesce((
      select jsonb_agg(jsonb_build_object('url', targets.url, 'kind', targets.kind, 'check', targets.check_row,
        'source_page_ids', (select coalesce(jsonb_agg(linked.page_id order by linked.page_id), '[]') from (
            select sources.page_id from sources where sources.to_url_hash = targets.url_hash order by sources.page_id limit 300) as linked),
        'source_pages_total', (select count(*) from sources where sources.to_url_hash = targets.url_hash))
        order by targets.url)
      from targets where exists (select 1 from sources where sources.to_url_hash = targets.url_hash)), '[]'),
    'coverage', (
      select jsonb_build_object(
        'fetched', count(*) filter (where crawl.status = 'fetched'), 'failed', count(*) filter (where crawl.status = 'failed'),
        'pending', count(*) filter (where crawl.status = 'pending'), 'leased', count(*) filter (where crawl.status = 'leased'),
        'skipped', coalesce((select jsonb_object_agg(reasons.skip_reason, reasons.n) from (
            select skip_reason, count(*) as n from public.analysis_crawl_urls
            where run_id = p_run_id and status = 'skipped' group by skip_reason) as reasons), '{}'),
        'partial', bool_or(crawl.status = 'failed' or crawl.skip_reason in
          ('limit', 'budget', 'provider_unavailable', 'time_limit', 'step_limit', 'not_completed', 'lease_expired')))
      from public.analysis_crawl_urls as crawl where crawl.run_id = p_run_id)
  ) into result;
  return result;
end;
$$;

-- ---------------------------------------------------------------------------
-- Site findings
-- ---------------------------------------------------------------------------

-- Stores site-rule findings once. A finding about one page (page_id) is page-scoped; a group or link
-- target finding is site-scoped. Every finding lists its affected pages (analysis_finding_pages), which
-- must be pages of the run. Retries insert nothing twice (fingerprint and primary-key conflicts).
create or replace function public.save_site_findings(p_run_id uuid, p_findings jsonb, p_coverage jsonb)
returns integer
language plpgsql
set search_path = ''
as $$
declare
  run_row public.analysis_runs%rowtype;
  item jsonb;
  page_ids uuid[];
  finding_id uuid;
  inserted integer := 0;
begin
  if jsonb_typeof(p_findings) is distinct from 'array' or jsonb_array_length(p_findings) > 1000
    or jsonb_typeof(p_coverage) is distinct from 'object' or length(p_coverage::text) > 65536 then
    raise exception 'Site findings must be an array of at most 1,000 and coverage an object' using errcode = '22023';
  end if;
  run_row := app_private.lock_crawling_run(p_run_id, array['aggregating']);
  for item in select value from jsonb_array_elements(p_findings) loop
    if jsonb_typeof(item) is distinct from 'object' or jsonb_typeof(item -> 'evidence') is distinct from 'object'
      or length((item -> 'evidence')::text) > 32768 or coalesce(length(item ->> 'subject'), 0) not between 1 and 500
      or coalesce(item ->> 'attribution', 'website') <> 'website'
      or coalesce(item ->> 'category', '') not in ('metadata', 'content', 'links', 'canonical', 'indexability', 'international')
      or jsonb_typeof(item -> 'page_ids') is distinct from 'array' or jsonb_array_length(item -> 'page_ids') not between 1 and 300 then
      raise exception 'Invalid site finding' using errcode = '22023';
    end if;
    page_ids := array(select distinct value::uuid from jsonb_array_elements_text(item -> 'page_ids'));
    if (select count(*) from public.analysis_pages where run_id = p_run_id and id = any (page_ids)) <> cardinality(page_ids)
      or (item ->> 'page_id' is not null and not ((item ->> 'page_id')::uuid = any (page_ids))) then
      raise exception 'Affected pages must be pages of the run' using errcode = '22023';
    end if;
    finding_id := null;
    insert into public.analysis_findings (run_id, page_id, project_id, organization_id, scope, rule_id, rule_version,
      category, severity, title, description, recommendation, evidence, subject, attribution)
    values (run_row.id, (item ->> 'page_id')::uuid, run_row.project_id, run_row.organization_id,
      case when item ->> 'page_id' is null then 'site' else 'page' end, item ->> 'rule_id', (item ->> 'rule_version')::integer,
      item ->> 'category', item ->> 'severity', item ->> 'title', item ->> 'description', item ->> 'recommendation',
      item -> 'evidence', item ->> 'subject', 'website')
    on conflict (run_id, fingerprint) do nothing
    returning id into finding_id;
    if finding_id is not null then
      inserted := inserted + 1;
    else
      select id into finding_id from public.analysis_findings
      where run_id = p_run_id and rule_id = item ->> 'rule_id' and subject = item ->> 'subject'
        and page_id is not distinct from (item ->> 'page_id')::uuid;
    end if;
    insert into public.analysis_finding_pages (finding_id, page_id, run_id, project_id, organization_id)
    select finding_id, affected, run_row.id, run_row.project_id, run_row.organization_id from unnest(page_ids) as affected
    on conflict do nothing;
  end loop;
  insert into public.analysis_run_summaries (run_id, project_id, organization_id, site_rule_coverage)
  values (run_row.id, run_row.project_id, run_row.organization_id, p_coverage)
  on conflict (run_id) do update set site_rule_coverage = excluded.site_rule_coverage;
  update public.analysis_runs set heartbeat_at = now() where id = p_run_id;
  return inserted;
end;
$$;

-- ---------------------------------------------------------------------------
-- Summary
-- ---------------------------------------------------------------------------

-- As in the hardening migration, plus findings by rule, duplicate groups, broken-link source pages,
-- redirected targets, crawl limitations and usage. Site-rule coverage is written by save_site_findings.
create or replace function public.write_run_summary(p_run_id uuid)
returns void
language plpgsql
set search_path = ''
as $$
declare
  run_row public.analysis_runs%rowtype;
begin
  run_row := app_private.lock_crawling_run(p_run_id, array['aggregating']);
  perform app_private.calculate_internal_inlinks(p_run_id);
  insert into public.analysis_run_summaries (run_id, project_id, organization_id, pages_fetched, pages_failed,
    pages_skipped, findings_total, pages_with_findings, findings_by_severity, findings_by_category,
    pages_by_status_class, pages_by_indexability, limitations_total, findings_by_attribution, pages_failed_by_attribution,
    broken_links, broken_links_via_redirect, link_targets_eligible, link_targets_planned, link_check_requests,
    link_checks_by_outcome, duplicate_groups, findings_by_rule, broken_link_source_pages, redirected_links,
    crawl_limitations, usage)
  select run_row.id, run_row.project_id, run_row.organization_id,
    (select count(*) from public.analysis_crawl_urls where run_id = p_run_id and status = 'fetched'),
    (select count(*) from public.analysis_crawl_urls where run_id = p_run_id and status = 'failed'),
    (select count(*) from public.analysis_crawl_urls where run_id = p_run_id and status = 'skipped'),
    (select count(*) from public.analysis_findings where run_id = p_run_id and attribution = 'website'),
    (select count(distinct page_id) from public.analysis_findings
      where run_id = p_run_id and page_id is not null and attribution = 'website'),
    coalesce((select jsonb_object_agg(severity, n) from (select severity, count(*) as n from public.analysis_findings
              where run_id = p_run_id and attribution = 'website' group by severity) as s), '{}'),
    coalesce((select jsonb_object_agg(category, n) from (select category, count(*) as n from public.analysis_findings
              where run_id = p_run_id and attribution = 'website' group by category) as c), '{}'),
    coalesce((select jsonb_object_agg(class, n) from (
              select case when fetch_status = 'failed' then 'failed'
                          else coalesce((http_status / 100)::text || 'xx', 'unknown') end as class, count(*) as n
              from public.analysis_pages where run_id = p_run_id group by 1) as h), '{}'),
    coalesce((select jsonb_object_agg(coalesce(indexability, 'not_collected'), n) from (
              select indexability, count(*) as n from public.analysis_pages where run_id = p_run_id group by 1) as i), '{}'),
    (select count(*) from public.analysis_findings where run_id = p_run_id and attribution <> 'website'),
    coalesce((select jsonb_object_agg(attribution, n) from (select attribution, count(*) as n from public.analysis_findings
              where run_id = p_run_id group by attribution) as a), '{}'),
    coalesce((select jsonb_object_agg(failure_attribution, n) from (
              select failure_attribution, count(*) as n from public.analysis_pages
              where run_id = p_run_id and fetch_status = 'failed' group by failure_attribution) as f), '{}'),
    (select count(*) from public.analysis_url_checks where run_id = p_run_id and outcome = 'confirmed_broken'),
    (select count(*) from public.analysis_url_checks where run_id = p_run_id and outcome = 'confirmed_broken' and broken_via_redirect),
    (select count(*) from app_private.link_check_targets(p_run_id)),
    (select count(*) from public.analysis_url_checks where run_id = p_run_id),
    (select coalesce(sum(requests), 0) from public.analysis_url_checks where run_id = p_run_id),
    coalesce((select jsonb_object_agg(coalesce(outcome, 'open'), n) from (select outcome, count(*) as n
              from public.analysis_url_checks where run_id = p_run_id group by outcome) as l), '{}'),
    (select count(*) from public.analysis_findings where run_id = p_run_id and rule_id in
      ('metadata.title.duplicate', 'metadata.description.duplicate', 'content.duplicate', 'content.near_duplicate')),
    coalesce((select jsonb_object_agg(rule_id, n) from (select rule_id, count(*) as n from public.analysis_findings
              where run_id = p_run_id and attribution = 'website' group by rule_id) as r), '{}'),
    (select count(distinct affected.page_id) from public.analysis_finding_pages as affected
      join public.analysis_findings as finding on finding.id = affected.finding_id
      where finding.run_id = p_run_id and finding.rule_id in ('links.internal.broken', 'links.internal.redirects_to_broken')),
    (select count(*) from public.analysis_url_checks where run_id = p_run_id and outcome = 'redirected'),
    jsonb_build_object(
      'partial', exists (select 1 from public.analysis_crawl_urls where run_id = p_run_id and (status = 'failed' or skip_reason in
        ('limit', 'budget', 'provider_unavailable', 'time_limit', 'step_limit', 'not_completed', 'lease_expired'))),
      'skipped_by_reason', coalesce((select jsonb_object_agg(skip_reason, n) from (select skip_reason, count(*) as n
        from public.analysis_crawl_urls where run_id = p_run_id and status = 'skipped' group by skip_reason) as k), '{}'),
      'link_checks_not_concluded', (select count(*) from public.analysis_url_checks where run_id = p_run_id
        and outcome in ('temporarily_unreachable', 'rate_limited', 'access_restricted', 'unchecked', 'inconclusive', 'budget_skipped'))),
    jsonb_build_object(
      'firecrawl', jsonb_build_object(
        'requests', (select coalesce(sum(request_count), 0) from public.provider_usage where run_id = p_run_id and provider = 'firecrawl'),
        'credits_reported', (select sum(credits_used) from public.provider_usage
          where run_id = p_run_id and provider = 'firecrawl' and credits_basis = 'reported'),
        'credits_estimated', (select sum(credits_used) from public.provider_usage
          where run_id = p_run_id and provider = 'firecrawl' and credits_basis = 'estimated'),
        'requests_without_credit_basis', (select count(*) from public.provider_usage
          where run_id = p_run_id and provider = 'firecrawl' and credits_basis = 'unknown'),
        'by_outcome', coalesce((select jsonb_object_agg(outcome, n) from (select outcome, count(*) as n from public.provider_usage
          where run_id = p_run_id and provider = 'firecrawl' group by outcome) as u), '{}')),
      'direct_http', jsonb_build_object(
        'link_check_requests', (select coalesce(sum(requests), 0) from public.analysis_url_checks where run_id = p_run_id)))
  on conflict (run_id) do update set
    pages_fetched = excluded.pages_fetched, pages_failed = excluded.pages_failed, pages_skipped = excluded.pages_skipped,
    findings_total = excluded.findings_total, pages_with_findings = excluded.pages_with_findings,
    findings_by_severity = excluded.findings_by_severity, findings_by_category = excluded.findings_by_category,
    pages_by_status_class = excluded.pages_by_status_class, pages_by_indexability = excluded.pages_by_indexability,
    limitations_total = excluded.limitations_total, findings_by_attribution = excluded.findings_by_attribution,
    pages_failed_by_attribution = excluded.pages_failed_by_attribution, broken_links = excluded.broken_links,
    broken_links_via_redirect = excluded.broken_links_via_redirect,
    link_targets_eligible = excluded.link_targets_eligible, link_targets_planned = excluded.link_targets_planned,
    link_check_requests = excluded.link_check_requests, link_checks_by_outcome = excluded.link_checks_by_outcome,
    duplicate_groups = excluded.duplicate_groups, findings_by_rule = excluded.findings_by_rule,
    broken_link_source_pages = excluded.broken_link_source_pages, redirected_links = excluded.redirected_links,
    crawl_limitations = excluded.crawl_limitations, usage = excluded.usage;
end;
$$;

revoke all on function public.site_rule_input(uuid) from public, anon, authenticated;
revoke all on function public.save_site_findings(uuid, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.site_rule_input(uuid) to service_role;
grant execute on function public.save_site_findings(uuid, jsonb, jsonb) to service_role;
