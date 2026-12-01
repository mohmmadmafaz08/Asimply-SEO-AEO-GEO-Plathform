-- M4.5a follow-up: failure attribution, website-only health metrics, sitemap membership.
--
-- * analysis_findings.attribution: website | provider | crawler_policy | unknown. Existing findings
--   (M2 homepage rules, M4.5a page rules) were all website observations: default 'website'.
-- * analysis_pages.failure_attribution: who a failed page's failure is attributed to (failed rows only).
-- * analysis_crawl_urls.in_sitemap: a sitemap read in this run lists the URL, independent of the
--   discovery source (the seed and link-first URLs keep their source and can still be listed).
-- * write_run_summary: severity, category and page counts cover website findings only; analysis
--   limitations (provider, crawler policy, unknown) are counted separately.

alter table public.analysis_findings
  add column attribution text not null default 'website'
    check (attribution in ('website', 'provider', 'crawler_policy', 'unknown'));

alter table public.analysis_pages
  add column failure_attribution text
    check (failure_attribution is null or failure_attribution in ('website', 'provider', 'crawler_policy', 'unknown')),
  add constraint analysis_pages_failure_attribution_failed
    check (failure_attribution is null or fetch_status = 'failed');

alter table public.analysis_crawl_urls add column in_sitemap boolean not null default false;

alter table public.analysis_run_summaries
  add column limitations_total integer not null default 0 check (limitations_total >= 0),
  add column findings_by_attribution jsonb not null default '{}' check (jsonb_typeof(findings_by_attribution) = 'object'),
  add column pages_failed_by_attribution jsonb not null default '{}'
    check (jsonb_typeof(pages_failed_by_attribution) = 'object');

-- ---------------------------------------------------------------------------
-- Sitemap membership
-- ---------------------------------------------------------------------------

create or replace function public.record_sitemap_membership(p_run_id uuid, p_url_hashes jsonb)
returns integer
language plpgsql
set search_path = ''
as $$
declare
  marked integer;
begin
  if jsonb_typeof(p_url_hashes) is distinct from 'array' or jsonb_array_length(p_url_hashes) > 1000
    or exists (select 1 from jsonb_array_elements(p_url_hashes) as h
               where jsonb_typeof(h) <> 'string' or (h #>> '{}') !~ '^[0-9a-f]{64}$') then
    raise exception 'URL hashes must be at most 1,000 hex sha-256 values' using errcode = '22023';
  end if;
  perform app_private.lock_crawling_run(p_run_id, array['discovering', 'fetching']);
  update public.analysis_crawl_urls
  set in_sitemap = true, updated_at = now()
  where run_id = p_run_id and not in_sitemap
    and url_hash = any (array(select decode(h, 'hex') from jsonb_array_elements_text(p_url_hashes) as h));
  get diagnostics marked = row_count;
  return marked;
end;
$$;
revoke all on function public.record_sitemap_membership(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.record_sitemap_membership(uuid, jsonb) to service_role;

drop function public.claim_crawl_urls(uuid, integer, text);
-- With p_lease_key, a URL already leased under that key is returned again instead of claiming a
-- new one, so a retried step processes the same URL and draws no extra budget.
create function public.claim_crawl_urls(p_run_id uuid, p_limit integer, p_lease_key text default null)
returns table (id uuid, url text, normalized_url text, depth smallint, attempts smallint, source text, in_sitemap boolean)
language plpgsql
set search_path = ''
as $$
#variable_conflict use_column
declare
  run_row public.analysis_runs%rowtype;
  reservation public.crawl_budget_reservations%rowtype;
  allowed integer;
  leased_ids uuid[];
begin
  run_row := app_private.lock_crawling_run(p_run_id, array['fetching']);
  if p_lease_key is not null and exists (
    select 1 from public.analysis_crawl_urls as c
    where c.run_id = p_run_id and c.lease_key = p_lease_key and c.status = 'leased'
  ) then
    return query
    select c.id, c.url, c.normalized_url, c.depth, c.attempts, c.source, c.in_sitemap from public.analysis_crawl_urls as c
    where c.run_id = p_run_id and c.lease_key = p_lease_key and c.status = 'leased'
    order by c.depth, c.seq;
    return;
  end if;

  select * into reservation from public.crawl_budget_reservations as r where r.run_id = p_run_id for update;
  allowed := least(
    greatest(coalesce(p_limit, 0), 0), 50,
    reservation.reserved - reservation.requests_issued,
    run_row.page_limit - (select count(*)::integer from public.analysis_crawl_urls as c
                          where c.run_id = p_run_id and c.status in ('fetched', 'leased'))
  );
  if allowed is null or allowed <= 0 then
    return;
  end if;

  with picked as (
    select c.id from public.analysis_crawl_urls as c
    where c.run_id = p_run_id and c.status = 'pending'
    order by c.depth, c.seq
    limit allowed
    for update skip locked
  ), leased as (
    update public.analysis_crawl_urls as c
    set status = 'leased', lease_until = now() + interval '5 minutes', attempts = c.attempts + 1,
        lease_key = p_lease_key, updated_at = now()
    from picked
    where c.id = picked.id
    returning c.id
  )
  select array_agg(leased.id) into leased_ids from leased;

  update public.crawl_budget_reservations as r
  set requests_issued = r.requests_issued + coalesce(cardinality(leased_ids), 0)
  where r.run_id = p_run_id;
  update public.analysis_runs as run set heartbeat_at = now() where run.id = p_run_id;

  return query
  select c.id, c.url, c.normalized_url, c.depth, c.attempts, c.source, c.in_sitemap
  from public.analysis_crawl_urls as c
  where c.id = any (coalesce(leased_ids, '{}'))
  order by c.depth, c.seq;
end;
$$;
revoke all on function public.claim_crawl_urls(uuid, integer, text) from public, anon, authenticated;
grant execute on function public.claim_crawl_urls(uuid, integer, text) to service_role;

-- ---------------------------------------------------------------------------
-- Findings and failed pages keep their attribution
-- ---------------------------------------------------------------------------

create or replace function app_private.insert_page_findings(
  p_run public.analysis_runs,
  p_page_id uuid,
  p_findings jsonb
)
returns void
language sql
set search_path = ''
as $$
  insert into public.analysis_findings (run_id, page_id, project_id, organization_id, scope, rule_id, rule_version,
    category, severity, title, description, recommendation, evidence, subject, attribution)
  select p_run.id, p_page_id, p_run.project_id, p_run.organization_id, 'page', f ->> 'rule_id',
    (f ->> 'rule_version')::integer, f ->> 'category', f ->> 'severity', f ->> 'title', f ->> 'description',
    f ->> 'recommendation', coalesce(nullif(f -> 'evidence', 'null'::jsonb), '{}'::jsonb), f ->> 'subject',
    coalesce(f ->> 'attribution', 'website')
  from jsonb_array_elements(coalesce(p_findings, '[]'::jsonb)) with ordinality as item(f, ordinal)
  order by ordinal
  on conflict (run_id, fingerprint) do nothing;
$$;

create or replace function public.complete_crawl_url(
  p_run_id uuid,
  p_url_id uuid,
  p_outcome text,
  p_code text,
  p_failed_page jsonb default null
)
returns text
language plpgsql
set search_path = ''
as $$
declare
  run_row public.analysis_runs%rowtype;
  crawl_url public.analysis_crawl_urls%rowtype;
  next_status text;
  new_page_id uuid;
begin
  if p_outcome is null or p_outcome not in ('retry', 'failed', 'skipped') then
    raise exception 'Unknown crawl outcome' using errcode = '22023';
  end if;
  if p_failed_page is not null and jsonb_typeof(p_failed_page) <> 'object' then
    raise exception 'Failed page must be an object' using errcode = '22023';
  end if;
  perform app_private.assert_page_findings(p_failed_page -> 'findings');
  run_row := app_private.lock_crawling_run(p_run_id, array['fetching']);
  select * into crawl_url from public.analysis_crawl_urls where id = p_url_id and run_id = p_run_id for update;
  if crawl_url.id is null then
    raise exception 'Crawl URL not found' using errcode = 'P0002';
  end if;
  if crawl_url.status in ('fetched', 'failed', 'skipped') then
    return crawl_url.status;
  end if;

  next_status := case
    when p_outcome = 'retry' and crawl_url.attempts < 3 then 'pending'
    when p_outcome = 'skipped' then 'skipped'
    else 'failed'
  end;

  if next_status = 'failed' and p_failed_page is not null then
    insert into public.analysis_pages (run_id, project_id, organization_id, url, normalized_url, url_hash, depth,
      source, fetch_status, fetch_error_code, failure_attribution, redirect_chain, head_source, content_stats, signal_status)
    values (run_row.id, run_row.project_id, run_row.organization_id, crawl_url.url, crawl_url.normalized_url,
      crawl_url.url_hash, crawl_url.depth, crawl_url.source, 'failed', p_code,
      coalesce(p_failed_page ->> 'failure_attribution', 'unknown'), p_failed_page -> 'redirect_chain',
      p_failed_page -> 'head_source', p_failed_page -> 'content_stats', p_failed_page -> 'signal_status')
    on conflict (run_id, url) do nothing
    returning id into new_page_id;
    if new_page_id is not null then
      perform app_private.insert_page_findings(run_row, new_page_id, p_failed_page -> 'findings');
      update public.analysis_runs set pages_done = pages_done + 1 where id = p_run_id;
    end if;
  end if;

  update public.analysis_crawl_urls
  set status = next_status,
      lease_until = null,
      page_id = coalesce(new_page_id, page_id),
      skip_reason = case when next_status = 'skipped' then p_code end,
      last_error_code = case when next_status <> 'skipped' then p_code else last_error_code end,
      updated_at = now()
  where id = p_url_id;
  perform app_private.refresh_crawl_counts(p_run_id);
  return next_status;
end;
$$;

-- ---------------------------------------------------------------------------
-- Summary: website issues and analysis limitations counted separately
-- ---------------------------------------------------------------------------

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
    pages_by_status_class, pages_by_indexability, limitations_total, findings_by_attribution, pages_failed_by_attribution)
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
              where run_id = p_run_id and fetch_status = 'failed' group by failure_attribution) as f), '{}')
  on conflict (run_id) do update set
    pages_fetched = excluded.pages_fetched, pages_failed = excluded.pages_failed, pages_skipped = excluded.pages_skipped,
    findings_total = excluded.findings_total, pages_with_findings = excluded.pages_with_findings,
    findings_by_severity = excluded.findings_by_severity, findings_by_category = excluded.findings_by_category,
    pages_by_status_class = excluded.pages_by_status_class, pages_by_indexability = excluded.pages_by_indexability,
    limitations_total = excluded.limitations_total, findings_by_attribution = excluded.findings_by_attribution,
    pages_failed_by_attribution = excluded.pages_failed_by_attribution;
end;
$$;


-- ---------------------------------------------------------------------------
-- Frontier closure without a result is a skip, not a page failure
-- ---------------------------------------------------------------------------
-- "failed" now always means a failed page row exists (complete_crawl_url), so page rows, pages_done,
-- pages_total and the summary agree. A lease closed when fetching ends (not_completed) or expired
-- after its last attempt (lease_expired) never produced a result; both still make the run partial.

alter table public.analysis_crawl_urls drop constraint analysis_crawl_urls_skip_reason_check;
alter table public.analysis_crawl_urls add constraint analysis_crawl_urls_skip_reason_check check (
  skip_reason is null or skip_reason in (
    'robots', 'out_of_scope', 'depth', 'limit', 'budget', 'non_html', 'duplicate_redirect',
    'provider_unavailable', 'time_limit', 'step_limit', 'not_completed', 'lease_expired'
  ));

create or replace function public.release_expired_crawl_leases(p_run_id uuid default null)
returns integer
language plpgsql
set search_path = ''
as $$
declare
  released integer;
begin
  update public.analysis_crawl_urls
  set status = case when attempts >= 3 then 'skipped' else 'pending' end,
      skip_reason = case when attempts >= 3 then 'lease_expired' end,
      last_error_code = case when attempts >= 3 then 'LEASE_EXPIRED' else last_error_code end,
      lease_until = null,
      updated_at = now()
  where status = 'leased' and lease_until < now() and (p_run_id is null or run_id = p_run_id);
  get diagnostics released = row_count;
  return released;
end;
$$;

-- As in the coordinator migration, except that open leases close as skipped (not_completed).
create or replace function public.transition_analysis_run(
  p_run_id uuid,
  p_status text,
  p_stage text,
  p_error_code text default null,
  p_error_message text default null
)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  run_row public.analysis_runs%rowtype;
  reservation public.crawl_budget_reservations%rowtype;
begin
  select * into run_row from public.analysis_runs where id = p_run_id for update;
  if run_row.id is null then
    raise exception 'Analysis run not found' using errcode = 'P0002';
  end if;
  if run_row.status in ('succeeded', 'failed') and (run_row.status, run_row.stage) <> (p_status, p_stage) then
    raise exception 'Analysis run already finished as %', run_row.status using errcode = 'AT002';
  end if;
  if not app_private.analysis_transition_allowed(run_row.scope, run_row.status, run_row.stage, p_status, p_stage) then
    raise exception 'Invalid analysis transition %/% -> %/%',
      run_row.status, run_row.stage, p_status, p_stage using errcode = 'AT001';
  end if;

  if run_row.scope = 'site' and run_row.stage = 'fetching' and p_status = 'running' and p_stage <> 'fetching' then
    select * into reservation from public.crawl_budget_reservations where run_id = p_run_id;
    update public.analysis_crawl_urls
    set status = 'skipped',
        skip_reason = case when reservation.requests_issued >= reservation.reserved then 'budget' else 'limit' end,
        updated_at = now()
    where run_id = p_run_id and status = 'pending';
    -- A lease still open here ended without any result: not a page failure (no failed page row).
    update public.analysis_crawl_urls
    set status = 'skipped', skip_reason = 'not_completed', lease_until = null, last_error_code = 'NOT_COMPLETED', updated_at = now()
    where run_id = p_run_id and status = 'leased';
    perform app_private.refresh_crawl_counts(p_run_id);
    update public.analysis_runs
    set pages_total = (select count(*) from public.analysis_crawl_urls
                       where run_id = p_run_id and status in ('fetched', 'failed'))
    where id = p_run_id;
  end if;

  update public.analysis_runs
  set status = p_status,
      stage = p_stage,
      started_at = coalesce(started_at, case when p_status = 'running' then now() end),
      heartbeat_at = now(),
      finished_at = case when p_status in ('succeeded', 'failed') then coalesce(finished_at, now()) end,
      error_code = case when p_status = 'failed' then coalesce(p_error_code, error_code, 'ANALYSIS_FAILED') end,
      error_message = case when p_status = 'failed' then left(coalesce(p_error_message, error_message), 500) end,
      pages_done = case when p_status = 'succeeded'
        then (select count(*) from public.analysis_pages where run_id = p_run_id) else pages_done end,
      findings_count = case when p_status = 'succeeded'
        then (select count(*) from public.analysis_findings where run_id = p_run_id) else findings_count end,
      partial = case when p_status = 'succeeded' and scope = 'site' then exists (
          select 1 from public.analysis_crawl_urls as crawl_url
          where crawl_url.run_id = p_run_id
            and (crawl_url.status = 'failed' or crawl_url.skip_reason in
                 ('limit', 'budget', 'provider_unavailable', 'time_limit', 'step_limit', 'not_completed', 'lease_expired'))
        ) else partial end
  where id = p_run_id
  returning * into run_row;

  return jsonb_build_object(
    'id', run_row.id, 'project_id', run_row.project_id, 'organization_id', run_row.organization_id,
    'status', run_row.status, 'stage', run_row.stage
  );
end;
$$;
