-- M4.5a: page audit findings saved with their page, failed pages, crawl-scoped internal inlinks.
--
-- * analysis_pages.inlinks_internal is unknown (null) until calculated. No code ever calculated the
--   stored zeros, so they become null. The count is crawl-scoped: distinct fetched pages of the same
--   run that link to the page, excluding the page itself. It is not a website-wide count.
-- * save_crawled_page stores the page's findings in the same transaction (bounded, validated).
-- * complete_crawl_url gains an optional failed-page record: a final failure stores a page row
--   (fetch_status = 'failed') with its availability findings, atomically with the frontier update.
-- * claim_crawl_urls also returns where a URL was discovered (sitemap-listed pages are known).
-- * write_run_summary calculates inlinks first and classifies failed pages as 'failed'.

-- ---------------------------------------------------------------------------
-- Inlinks: unknown until calculated
-- ---------------------------------------------------------------------------

alter table public.analysis_pages alter column inlinks_internal drop not null;
alter table public.analysis_pages alter column inlinks_internal drop default;
update public.analysis_pages set inlinks_internal = null where inlinks_internal is not null;
comment on column public.analysis_pages.inlinks_internal is
  'Distinct fetched pages of the same run linking to this page (self-links excluded). Crawl-scoped: '
  'pages not crawled are not counted. Null until calculated when the run is aggregated.';

create or replace function app_private.calculate_internal_inlinks(p_run_id uuid)
returns void
language sql
set search_path = ''
as $$
  update public.analysis_pages as page
  set inlinks_internal = counted.linking_pages
  from (
    select target.id, count(distinct link.page_id)::integer as linking_pages
    from public.analysis_pages as target
    left join public.analysis_page_links as link
      on link.run_id = target.run_id and link.to_url_hash = target.url_hash
     and link.is_internal and link.page_id <> target.id
    where target.run_id = p_run_id and target.url_hash is not null
    group by target.id
  ) as counted
  where page.id = counted.id and page.inlinks_internal is distinct from counted.linking_pages;
$$;
revoke all on function app_private.calculate_internal_inlinks(uuid) from public, anon, authenticated;
grant execute on function app_private.calculate_internal_inlinks(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- Page findings: one validated, bounded insert shared by fetched and failed pages
-- ---------------------------------------------------------------------------

create or replace function app_private.assert_page_findings(p_findings jsonb)
returns void
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_findings is null or jsonb_typeof(p_findings) = 'null' then
    return;
  end if;
  if jsonb_typeof(p_findings) <> 'array' or jsonb_array_length(p_findings) > 50 then
    raise exception 'Page findings must be an array of at most 50 entries' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_findings) as f
    where jsonb_typeof(f) <> 'object'
       or (f ? 'evidence' and jsonb_typeof(f -> 'evidence') not in ('object', 'null'))
       or octet_length(coalesce(f -> 'evidence', '{}'::jsonb)::text) > 32768
  ) then
    raise exception 'Page finding evidence must be an object of at most 32 KB' using errcode = '22023';
  end if;
end;
$$;
revoke all on function app_private.assert_page_findings(jsonb) from public, anon, authenticated;
grant execute on function app_private.assert_page_findings(jsonb) to service_role;

-- Column checks (rule id pattern, category, severity, text lengths, subject length) reject the rest.
-- The fingerprint trigger fills sha256(rule_id | page url | subject).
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
    category, severity, title, description, recommendation, evidence, subject)
  select p_run.id, p_page_id, p_run.project_id, p_run.organization_id, 'page', f ->> 'rule_id',
    (f ->> 'rule_version')::integer, f ->> 'category', f ->> 'severity', f ->> 'title', f ->> 'description',
    f ->> 'recommendation', coalesce(nullif(f -> 'evidence', 'null'::jsonb), '{}'::jsonb), f ->> 'subject'
  from jsonb_array_elements(coalesce(p_findings, '[]'::jsonb)) with ordinality as item(f, ordinal)
  order by ordinal
  on conflict (run_id, fingerprint) do nothing;
$$;
revoke all on function app_private.insert_page_findings(public.analysis_runs, uuid, jsonb) from public, anon, authenticated;
grant execute on function app_private.insert_page_findings(public.analysis_runs, uuid, jsonb) to service_role;

-- ---------------------------------------------------------------------------
-- Page save: page, evidence, findings and usage in one transaction
-- ---------------------------------------------------------------------------

create or replace function public.save_crawled_page(
  p_run_id uuid,
  p_crawl_url_id uuid,
  p_page jsonb,
  p_credits_used numeric,
  p_usage_key text
)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  run_row public.analysis_runs%rowtype;
  crawl_url public.analysis_crawl_urls%rowtype;
  new_page_id uuid;
begin
  if jsonb_typeof(p_page) is distinct from 'object' then
    raise exception 'Page must be an object' using errcode = '22023';
  end if;
  if coalesce(jsonb_array_length(p_page -> 'links'), 0) > 500
    or coalesce(jsonb_array_length(p_page -> 'headings'), 0) > 200
    or coalesce(jsonb_array_length(p_page -> 'images'), 0) > 200
    or coalesce(jsonb_array_length(p_page -> 'questions'), 0) > 100
    or coalesce(jsonb_array_length(p_page -> 'entities'), 0) > 50
    or coalesce(jsonb_array_length(p_page -> 'structured_data'), 0) > 50 then
    raise exception 'Page evidence exceeds its bounds' using errcode = '22023';
  end if;
  perform app_private.assert_page_findings(p_page -> 'findings');
  run_row := app_private.lock_crawling_run(p_run_id, array['fetching']);
  select * into crawl_url from public.analysis_crawl_urls where id = p_crawl_url_id and run_id = p_run_id for update;
  if crawl_url.id is null then
    raise exception 'Crawl URL not found' using errcode = 'P0002';
  end if;
  if crawl_url.status = 'fetched' then
    return crawl_url.page_id;
  end if;

  insert into public.analysis_pages (
    run_id, project_id, organization_id, url, normalized_url, url_hash, depth, source, final_url, http_status,
    fetch_status, title, meta_description, lang, canonical_url, canonical_kind, meta_robots, x_robots_tag,
    indexability, indexability_reasons, hreflang, h1_count, word_count, internal_link_count, external_link_count,
    content_hash, simhash, structured_data_types, redirect_chain, social, head_source, head_source_differs,
    content_stats, signal_status, headings
  )
  values (
    run_row.id, run_row.project_id, run_row.organization_id, crawl_url.url, crawl_url.normalized_url,
    crawl_url.url_hash, crawl_url.depth, crawl_url.source, p_page ->> 'final_url', (p_page ->> 'http_status')::integer,
    'fetched', p_page ->> 'title', p_page ->> 'meta_description', p_page ->> 'lang',
    p_page ->> 'canonical_url', p_page ->> 'canonical_kind', p_page ->> 'meta_robots', p_page ->> 'x_robots_tag',
    p_page ->> 'indexability', app_private.jsonb_text_array(p_page -> 'indexability_reasons'), p_page -> 'hreflang',
    (p_page ->> 'h1_count')::smallint, coalesce((p_page ->> 'word_count')::integer, 0),
    coalesce((p_page ->> 'internal_link_count')::integer, 0), coalesce((p_page ->> 'external_link_count')::integer, 0),
    decode(p_page ->> 'content_hash', 'hex'), (p_page ->> 'simhash')::bigint,
    app_private.jsonb_text_array(p_page -> 'structured_data_types'), p_page -> 'redirect_chain', p_page -> 'social',
    p_page -> 'head_source', app_private.jsonb_text_array(p_page -> 'head_source_differs'), p_page -> 'content_stats',
    p_page -> 'signal_status',
    coalesce((select jsonb_agg(jsonb_build_object('level', (h ->> 'level')::integer, 'text', h ->> 'text') order by ordinal)
              from jsonb_array_elements(p_page -> 'headings') with ordinality as item(h, ordinal)), '[]'::jsonb)
  )
  on conflict (run_id, url) do nothing
  returning id into new_page_id;

  if new_page_id is null then
    -- Same URL already saved through another frontier entry (e.g. a redirect target).
    select id into new_page_id from public.analysis_pages where run_id = p_run_id and url = crawl_url.url;
  else
    insert into public.analysis_page_headings (page_id, position, run_id, project_id, organization_id, level, text,
      in_landmark, is_question)
    select new_page_id, ordinal - 1, run_row.id, run_row.project_id, run_row.organization_id, (h ->> 'level')::smallint,
      coalesce(h ->> 'text', ''), coalesce(h ->> 'in_landmark', 'none'), coalesce((h ->> 'is_question')::boolean, false)
    from jsonb_array_elements(coalesce(p_page -> 'headings', '[]')) with ordinality as item(h, ordinal);

    insert into public.analysis_page_links (run_id, project_id, organization_id, page_id, to_url, to_url_hash,
      is_internal, is_fragment, rel, target_blank, anchor_text, in_landmark, occurrences)
    select run_row.id, run_row.project_id, run_row.organization_id, new_page_id, l ->> 'to_url',
      decode(l ->> 'to_url_hash', 'hex'), (l ->> 'is_internal')::boolean, coalesce((l ->> 'is_fragment')::boolean, false),
      coalesce(app_private.jsonb_text_array(l -> 'rel'), '{}'), coalesce((l ->> 'target_blank')::boolean, false),
      l ->> 'anchor_text', coalesce(l ->> 'in_landmark', 'none'), coalesce((l ->> 'occurrences')::integer, 1)
    from jsonb_array_elements(coalesce(p_page -> 'links', '[]')) as l;

    insert into public.analysis_page_images (page_id, position, run_id, project_id, organization_id, src, src_kind,
      alt, width, height, loading, in_landmark, is_external)
    select new_page_id, ordinal - 1, run_row.id, run_row.project_id, run_row.organization_id, i ->> 'src',
      coalesce(i ->> 'src_kind', case when i ->> 'src' is null then 'missing' else 'url' end), i ->> 'alt',
      (i ->> 'width')::integer, (i ->> 'height')::integer, i ->> 'loading', coalesce(i ->> 'in_landmark', 'none'),
      coalesce((i ->> 'is_external')::boolean, false)
    from jsonb_array_elements(coalesce(p_page -> 'images', '[]')) with ordinality as item(i, ordinal);

    insert into public.analysis_page_questions (page_id, position, run_id, project_id, organization_id, source_kind,
      question, answer_present, answer_words, in_faq_section)
    select new_page_id, ordinal - 1, run_row.id, run_row.project_id, run_row.organization_id, q ->> 'source_kind',
      q ->> 'question', (q ->> 'answer_present')::boolean, (q ->> 'answer_words')::integer,
      coalesce((q ->> 'in_faq_section')::boolean, false)
    from jsonb_array_elements(coalesce(p_page -> 'questions', '[]')) with ordinality as item(q, ordinal);

    insert into public.analysis_entity_observations (page_id, position, run_id, project_id, organization_id, kind,
      value, source, observed_in)
    select new_page_id, ordinal - 1, run_row.id, run_row.project_id, run_row.organization_id, e ->> 'kind',
      e ->> 'value', e ->> 'source', e ->> 'observed_in'
    from jsonb_array_elements(coalesce(p_page -> 'entities', '[]')) with ordinality as item(e, ordinal);

    insert into public.analysis_structured_data (page_id, observed_in, position, run_id, project_id, organization_id,
      format, types, parse_ok, error, item_count, property_keys)
    select new_page_id, s ->> 'observed_in',
      (row_number() over (partition by s ->> 'observed_in' order by ordinal) - 1)::smallint,
      run_row.id, run_row.project_id, run_row.organization_id, s ->> 'format',
      coalesce(app_private.jsonb_text_array(s -> 'types'), '{}'), (s ->> 'parse_ok')::boolean, s ->> 'error',
      coalesce((s ->> 'item_count')::integer, 0), coalesce(app_private.jsonb_text_array(s -> 'property_keys'), '{}')
    from jsonb_array_elements(coalesce(p_page -> 'structured_data', '[]')) with ordinality as item(s, ordinal);

    perform app_private.insert_page_findings(run_row, new_page_id, p_page -> 'findings');

    update public.analysis_runs set pages_done = pages_done + 1 where id = p_run_id;
  end if;

  perform public.record_provider_usage(p_run_id, 'firecrawl', 'scrape', 1, p_credits_used, 'succeeded', p_usage_key);
  update public.analysis_crawl_urls
  set status = 'fetched', page_id = new_page_id, lease_until = null, updated_at = now()
  where id = p_crawl_url_id;
  update public.analysis_runs set heartbeat_at = now() where id = p_run_id;
  return new_page_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Completing a URL without a fetched page; a final failure may store a failed page
-- ---------------------------------------------------------------------------

drop function public.complete_crawl_url(uuid, uuid, text, text);
-- 'retry' (back to pending while attempts remain), 'failed' (p_code = error code) or 'skipped'
-- (p_code = skip reason). When the URL ends as failed and p_failed_page is given, a page row with
-- fetch_status 'failed', its signal provenance and its findings is stored in the same transaction.
create function public.complete_crawl_url(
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
      source, fetch_status, fetch_error_code, redirect_chain, head_source, content_stats, signal_status)
    values (run_row.id, run_row.project_id, run_row.organization_id, crawl_url.url, crawl_url.normalized_url,
      crawl_url.url_hash, crawl_url.depth, crawl_url.source, 'failed', p_code, p_failed_page -> 'redirect_chain',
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

revoke all on function public.complete_crawl_url(uuid, uuid, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.complete_crawl_url(uuid, uuid, text, text, jsonb) to service_role;

-- ---------------------------------------------------------------------------
-- Claims also report the discovery source
-- ---------------------------------------------------------------------------

drop function public.claim_crawl_urls(uuid, integer, text);
-- With p_lease_key, a URL already leased under that key is returned again instead of claiming a
-- new one, so a retried step processes the same URL and draws no extra budget.
create function public.claim_crawl_urls(p_run_id uuid, p_limit integer, p_lease_key text default null)
returns table (id uuid, url text, normalized_url text, depth smallint, attempts smallint, source text)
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
    select c.id, c.url, c.normalized_url, c.depth, c.attempts, c.source from public.analysis_crawl_urls as c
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
  select c.id, c.url, c.normalized_url, c.depth, c.attempts, c.source
  from public.analysis_crawl_urls as c
  where c.id = any (coalesce(leased_ids, '{}'))
  order by c.depth, c.seq;
end;
$$;

revoke all on function public.claim_crawl_urls(uuid, integer, text) from public, anon, authenticated;
grant execute on function public.claim_crawl_urls(uuid, integer, text) to service_role;

-- ---------------------------------------------------------------------------
-- Summary: inlinks first, failed pages as their own status class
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
    pages_by_status_class, pages_by_indexability)
  select run_row.id, run_row.project_id, run_row.organization_id,
    (select count(*) from public.analysis_crawl_urls where run_id = p_run_id and status = 'fetched'),
    (select count(*) from public.analysis_crawl_urls where run_id = p_run_id and status = 'failed'),
    (select count(*) from public.analysis_crawl_urls where run_id = p_run_id and status = 'skipped'),
    (select count(*) from public.analysis_findings where run_id = p_run_id),
    (select count(distinct page_id) from public.analysis_findings where run_id = p_run_id and page_id is not null),
    coalesce((select jsonb_object_agg(severity, n) from (select severity, count(*) as n from public.analysis_findings
              where run_id = p_run_id group by severity) as s), '{}'),
    coalesce((select jsonb_object_agg(category, n) from (select category, count(*) as n from public.analysis_findings
              where run_id = p_run_id group by category) as c), '{}'),
    coalesce((select jsonb_object_agg(class, n) from (
              select case when fetch_status = 'failed' then 'failed'
                          else coalesce((http_status / 100)::text || 'xx', 'unknown') end as class, count(*) as n
              from public.analysis_pages where run_id = p_run_id group by 1) as h), '{}'),
    coalesce((select jsonb_object_agg(coalesce(indexability, 'not_collected'), n) from (
              select indexability, count(*) as n from public.analysis_pages where run_id = p_run_id group by 1) as i), '{}')
  on conflict (run_id) do update set
    pages_fetched = excluded.pages_fetched, pages_failed = excluded.pages_failed, pages_skipped = excluded.pages_skipped,
    findings_total = excluded.findings_total, pages_with_findings = excluded.pages_with_findings,
    findings_by_severity = excluded.findings_by_severity, findings_by_category = excluded.findings_by_category,
    pages_by_status_class = excluded.pages_by_status_class, pages_by_indexability = excluded.pages_by_indexability;
end;
$$;
