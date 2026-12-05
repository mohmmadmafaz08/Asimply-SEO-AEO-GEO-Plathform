-- M4.8a: comparison data layer (plan docs/architecture/m4-8-comparison-plan.md §2, §7; decisions 1 and 6 approved).
--
-- audit_compare v2. Classification is unchanged: the same reassessment helpers, the same seven classes (new,
-- not_comparable_new, persistent, rule_changed, resolved, superseded, not_reassessed), reasons and bases.
--   * Performance: the paired CTE is MATERIALIZED. Not materialized, PostgreSQL inlined the evidence expression into
--     each of its two or three references, so reassessment ran about three times per unmatched finding (measured on
--     the 300 x 300 bench seed: 1,145 site_reassessment calls for 400 site findings; first page p50 2,054 ms).
--   * Filters: q (title, rule id or the finding page's masked URL; never an original URL) and source ('website':
--     either run attributes the finding to the website; 'limitations': either run does not). A finding whose
--     attribution changed between the runs matches both, so a change is never hidden from the website view.
--   * Filter fingerprint (1-50 hex digests): the compared finding(s) a shared detail link names, whatever page of the
--     list they are on; applied like the other filters (it never changes a classification).
--   * Sort (p_sort): class (default; class, severity, title), severity (severity, class, title) or title.
--   * Items: base_page_id / page_id (the finding's page in each run), other_page_id (a finding in one run only: the
--     page with the same address in the other run, e.g. the page now failing differently for superseded; null when
--     that run has no such page) and base_evidence_level / evidence_level (audit_internal.evidence_level, as Issues).
--   * Counts: matched_by_class (per class under every active filter except class) and matched_by_source (website /
--     limitations under every active filter except source). by_class, reasons and total keep their meaning.
--   * runs.base / runs.compared gain scope and engine_version.
-- The signature gains p_sort (last, with a default). The six-argument function is dropped first, so no overload is
-- left that PostgREST or a positional caller could find ambiguous; existing callers (named or positional) still match.
-- Security invoker under RLS, explicit grants (ADR 0005), as before.
--
-- audit_history: items gain engine_version and rule_manifest_source (null when not recorded), and summary gains
-- pages_skipped and skipped_by_reason (crawl_limitations.skipped_by_reason; null for summaries written before it
-- was recorded, never {}). Same signature, so create or replace keeps the grants.

drop function public.audit_compare(uuid, uuid, uuid, jsonb, text, integer);

create function public.audit_compare(
  p_project_id uuid, p_base_run_id uuid, p_run_id uuid, p_filters jsonb default '{}', p_cursor text default null,
  p_limit integer default null, p_sort text default null
)
returns jsonb
language plpgsql
stable
set search_path = ''
set plan_cache_mode = force_custom_plan
as $$
declare
  base_run public.analysis_runs%rowtype;
  run_row public.analysis_runs%rowtype;
  filters jsonb := audit_internal.filters(p_filters, array['class', 'severity', 'category', 'q', 'source', 'fingerprint']);
  classes text[] := audit_internal.text_list(filters, 'class',
    array['new', 'not_comparable_new', 'persistent', 'rule_changed', 'resolved', 'superseded', 'not_reassessed']);
  severities text[] := audit_internal.text_list(filters, 'severity', array['critical', 'high', 'medium', 'low']);
  categories text[] := audit_internal.text_list(filters, 'category', array['availability', 'metadata', 'headings', 'links',
    'content', 'indexability', 'canonical', 'structured_data', 'international']);
  source text := audit_internal.one_of(filters, 'source', array['website', 'limitations']);
  pattern text := audit_internal.search_pattern(filters);
  fingerprints text[] := audit_internal.text_list(filters, 'fingerprint', null, '^[0-9a-f]{64}$');
  sort text := coalesce(p_sort, 'class');
  page_size integer := audit_internal.page_limit(p_limit);
  base_manifest jsonb;
  run_manifest jsonb;
  extractor_same boolean;
  base_coverage jsonb;
  run_coverage jsonb;
  base_links_complete boolean;
  run_links_complete boolean;
  binding text;
  anchor text;
  result jsonb;
begin
  if sort not in ('class', 'severity', 'title') then
    perform audit_internal.fail('INVALID_SORT', 'sort must be class, severity or title');
  end if;
  select * into base_run from public.analysis_runs where id = p_base_run_id and project_id = p_project_id;
  select * into run_row from public.analysis_runs where id = p_run_id and project_id = p_project_id;
  if base_run.id is null or run_row.id is null then
    return jsonb_build_object('status', 'not_found');
  end if;
  if base_run.id = run_row.id or base_run.status <> 'succeeded' or run_row.status <> 'succeeded' or base_run.scope <> run_row.scope
    or (base_run.created_at, base_run.id) >= (run_row.created_at, run_row.id) then
    return jsonb_build_object('status', 'incompatible', 'reason', case
      when base_run.id = run_row.id then 'same_run'
      when base_run.status <> 'succeeded' or run_row.status <> 'succeeded' then 'run_not_succeeded'
      when base_run.scope <> run_row.scope then 'scope_differs'
      else 'base_not_older' end);
  end if;
  base_manifest := audit_internal.run_manifest(base_run);
  run_manifest := audit_internal.run_manifest(run_row);
  extractor_same := (base_manifest ->> 'extractor_version') is not distinct from (run_manifest ->> 'extractor_version');
  binding := audit_internal.binding(array['compare', p_project_id::text, p_base_run_id::text, p_run_id::text,
    array_to_string(classes, ','), array_to_string(severities, ','), array_to_string(categories, ','),
    'source=' || coalesce(source, ''), 'q=' || coalesce(pattern, ''), 'sort=' || sort,
    'fingerprint=' || coalesce(array_to_string(fingerprints, ','), '')]);
  anchor := audit_internal.cursor_anchor(p_cursor, 'compare', binding);
  if anchor is not null and anchor !~ '^[0-9a-f]{64}$' then
    perform audit_internal.fail('INVALID_CURSOR', 'malformed cursor');
  end if;

  base_coverage := (select summary.site_rule_coverage from public.analysis_run_summaries as summary where summary.run_id = p_base_run_id);
  run_coverage := (select summary.site_rule_coverage from public.analysis_run_summaries as summary where summary.run_id = p_run_id);
  base_links_complete := audit_internal.link_coverage_complete(base_run);
  run_links_complete := audit_internal.link_coverage_complete(run_row);

  with run_pages as (
    select page.run_id, page.url_key_hash as page_key,
      row(page.id, page.run_id, page.url_key_hash, page.url_hash, page.fetch_status, page.http_status, page.own_http_status,
        page.signal_status, page.content_stats, page.canonical_kind, page.canonical_hash, page.hreflang_hashes)::audit_internal.page_facts as page_row
    from public.analysis_pages as page where page.run_id in (p_base_run_id, p_run_id)
  ), base_findings as (
    select finding.id, finding.fingerprint, finding.rule_id, finding.rule_version, finding.subject, finding.severity,
      finding.severity_rank, finding.title, finding.category, finding.scope, finding.attribution, finding.page_id,
      page.url_display as page_url, page.url_key_hash as page_key
    from public.analysis_findings as finding left join public.analysis_pages as page on page.id = finding.page_id
    where finding.run_id = p_base_run_id
  ), run_findings as (
    select finding.id, finding.fingerprint, finding.rule_id, finding.rule_version, finding.subject, finding.severity,
      finding.severity_rank, finding.title, finding.category, finding.scope, finding.attribution, finding.page_id,
      page.url_display as page_url, page.url_key_hash as page_key
    from public.analysis_findings as finding left join public.analysis_pages as page on page.id = finding.page_id
    where finding.run_id = p_run_id
  ), paired as materialized (
    -- Materialized: evidence is evaluated once per row (see the header).
    select coalesce(current.fingerprint, previous.fingerprint) as fingerprint, previous.id as base_finding_id,
      current.id as finding_id, previous.rule_version as base_version, current.rule_version as version,
      previous.attribution as base_attribution, current.attribution as attribution,
      previous.page_id as base_page_id, current.page_id as page_id,
      -- Present in one run only: the page with the same address in the other run (the page that was re-examined).
      case when previous.id is null or current.id is null then (other_page.page_row).id end as other_page_id,
      coalesce(current.rule_id, previous.rule_id) as rule_id, coalesce(current.severity, previous.severity) as severity,
      coalesce(current.severity_rank, previous.severity_rank) as severity_rank, coalesce(current.title, previous.title) as title,
      coalesce(current.category, previous.category) as category, coalesce(current.scope, previous.scope) as scope,
      coalesce(current.page_url, previous.page_url) as page_url,
      case
        -- A run without a recorded manifest (site runs before M4.6) supports neither "new" nor "resolved".
        when (previous.id is null or current.id is null) and (base_manifest is null or run_manifest is null)
          then 'rule_version_unknown'
        when previous.id is null then audit_internal.reassessment(current.id, current.rule_id, current.rule_version, current.subject,
          current.page_key, current.attribution, base_run, base_manifest, extractor_same, evidence_rule, other_page.page_row,
          base_coverage -> current.rule_id, base_links_complete)
        when current.id is null then audit_internal.reassessment(previous.id, previous.rule_id, previous.rule_version, previous.subject,
          previous.page_key, previous.attribution, run_row, run_manifest, extractor_same, evidence_rule, other_page.page_row,
          run_coverage -> previous.rule_id, run_links_complete)
      end as evidence
    from base_findings as previous full outer join run_findings as current on current.fingerprint = previous.fingerprint
    left join audit_internal.rule_evidence as evidence_rule on evidence_rule.rule_id = coalesce(current.rule_id, previous.rule_id)
    left join run_pages as other_page
      on other_page.run_id = case when previous.id is null then p_base_run_id else p_run_id end
     and other_page.page_key = coalesce(current.page_key, previous.page_key)
  ), classified as (
    select paired.*,
      case
        when base_finding_id is not null and finding_id is not null then
          case when base_version = version then 'persistent' else 'rule_changed' end
        when finding_id is null then case when evidence like 'ok:%' then 'resolved' when evidence like 'changed:%' then 'superseded'
          else 'not_reassessed' end
        -- New in the newer run: the base run observed the page (a different failure there still makes this one new).
        else case when evidence like 'ok:%' or evidence like 'changed:%' then 'new' else 'not_comparable_new' end
      end as class
    from paired
  ), flagged as materialized (
    select classified.*, encode(fingerprint, 'hex') as key,
      array_position(array['new', 'not_comparable_new', 'persistent', 'rule_changed', 'resolved', 'superseded',
        'not_reassessed'], class) as class_rank,
      (severities is null or severity = any (severities)) and (categories is null or category = any (categories))
        and (pattern is null or title ilike pattern or rule_id ilike pattern or page_url ilike pattern)
        and (fingerprints is null or encode(fingerprint, 'hex') = any (fingerprints)) as m_other,
      (classes is null or class = any (classes)) as m_class,
      (base_attribution = 'website' or attribution = 'website') as is_website,
      (coalesce(base_attribution, 'website') <> 'website' or coalesce(attribution, 'website') <> 'website') as is_limitation
    from classified
  ), sourced as (
    select flagged.*,
      (source is null or (source = 'website' and is_website) or (source = 'limitations' and is_limitation)) as m_source
    from flagged
  ), matched as materialized (
    select sourced.*,
      case sort when 'class' then class_rank when 'severity' then severity_rank::integer else 0 end as sort_a,
      case sort when 'class' then severity_rank::integer when 'severity' then class_rank else 0 end as sort_b
    from sourced where m_other and m_class and m_source
  ), anchor_row as (
    select sort_a, sort_b, title, key from matched where anchor is not null and key = anchor
  ), page_rows as (
    select matched.*, row_number() over (order by sort_a, sort_b, title, key) as position from matched
    where anchor is null or (sort_a, sort_b, title, key) > (select a.sort_a, a.sort_b, a.title, a.key from anchor_row as a)
    order by sort_a, sort_b, title, key limit page_size + 1
  )
  select jsonb_build_object('status', 'ok', 'limit', page_size, 'sort', sort,
    'anchor_found', anchor is null or exists (select 1 from anchor_row),
    'runs', jsonb_build_object(
      'base', jsonb_build_object('id', base_run.id, 'created_at', base_run.created_at, 'partial', base_run.partial,
        'scope', base_run.scope, 'engine_version', base_run.engine_version,
        'manifest', base_manifest ->> 'source', 'extractor_version', base_manifest ->> 'extractor_version'),
      'compared', jsonb_build_object('id', run_row.id, 'created_at', run_row.created_at, 'partial', run_row.partial,
        'scope', run_row.scope, 'engine_version', run_row.engine_version,
        'manifest', run_manifest ->> 'source', 'extractor_version', run_manifest ->> 'extractor_version')),
    'coverage', jsonb_build_object(
      'base_pages', (select count(*) from public.analysis_pages where run_id = p_base_run_id and coalesce(fetch_status, 'fetched') = 'fetched'),
      'compared_pages', (select count(*) from public.analysis_pages where run_id = p_run_id and coalesce(fetch_status, 'fetched') = 'fetched'),
      'base_pages_reassessed', (select count(*) from public.analysis_pages as previous
        where previous.run_id = p_base_run_id and coalesce(previous.fetch_status, 'fetched') = 'fetched'
          and exists (select 1 from public.analysis_pages as current where current.run_id = p_run_id
                      and coalesce(current.fetch_status, 'fetched') = 'fetched' and current.url_key_hash = previous.url_key_hash)),
      'extractor_compatible', extractor_same,
      'limitations', to_jsonb(array_remove(array[
        case when base_manifest is null then 'base_rule_versions_unknown' end,
        case when run_manifest is null then 'compared_rule_versions_unknown' end,
        case when not extractor_same then 'extractor_changed' end,
        case when base_run.partial then 'base_run_partial' end,
        case when run_row.partial then 'compared_run_partial' end], null))),
    'counts', (select jsonb_build_object('total', count(*),
        'by_class', coalesce((select jsonb_object_agg(class, n) from (select class, count(*) as n from flagged group by 1) as c), '{}'),
        'matched_by_class', coalesce((select jsonb_object_agg(class, n) from (select class, count(*) as n from sourced
          where m_other and m_source group by 1) as c), '{}'),
        'matched_by_source', (select jsonb_build_object('website', count(*) filter (where is_website),
          'limitations', count(*) filter (where is_limitation)) from flagged where m_other and m_class),
        'reasons', coalesce((select jsonb_object_agg(evidence, n) from (select evidence, count(*) as n from flagged
          where class in ('not_reassessed', 'not_comparable_new') group by 1) as r), '{}'),
        'attribution_changed', count(*) filter (where class = 'persistent' and base_attribution <> attribution))
      from flagged),
    'total', (select count(*) from matched), 'returned', (select count(*) from page_rows where position <= page_size),
    'has_more', (select count(*) from page_rows) > page_size,
    'next_cursor', case when (select count(*) from page_rows) > page_size then audit_internal.cursor_encode('compare', binding,
      (select key from page_rows where position = page_size)) end,
    'items', coalesce((select jsonb_agg(jsonb_build_object('fingerprint', key, 'class', class,
      'basis', case when evidence like 'ok:%' then substr(evidence, 4) when evidence like 'changed:%' then substr(evidence, 9) end,
      'reason', case when class in ('not_reassessed', 'not_comparable_new') then evidence end,
      'rule_id', rule_id, 'base_rule_version', base_version, 'rule_version', version, 'severity', severity, 'category', category,
      'title', title, 'scope', scope, 'page_url', page_url, 'base_attribution', base_attribution, 'attribution', attribution,
      'base_finding_id', base_finding_id, 'finding_id', finding_id, 'base_page_id', base_page_id, 'page_id', page_id,
      'other_page_id', other_page_id,
      -- Evidence levels of the returned rows only (masked evidence, as the Issues list).
      'base_evidence_level', (select audit_internal.evidence_level(finding.attribution, level.level, level.observations_required,
          finding.evidence_display) from public.analysis_findings as finding
        left join audit_internal.rule_levels as level on level.rule_id = finding.rule_id where finding.id = base_finding_id),
      'evidence_level', (select audit_internal.evidence_level(finding.attribution, level.level, level.observations_required,
          finding.evidence_display) from public.analysis_findings as finding
        left join audit_internal.rule_levels as level on level.rule_id = finding.rule_id where finding.id = page_rows.finding_id))
      order by position)
      from page_rows where position <= page_size), '[]'::jsonb))
  into result;
  if not (result ->> 'anchor_found')::boolean then
    perform audit_internal.fail('INVALID_CURSOR', 'the cursor row is no longer in this result');
  end if;
  return result - 'anchor_found';
end;
$$;

revoke all on function public.audit_compare(uuid, uuid, uuid, jsonb, text, integer, text) from public, anon, authenticated;
grant execute on function public.audit_compare(uuid, uuid, uuid, jsonb, text, integer, text) to authenticated, service_role;

create or replace function public.audit_history(p_project_id uuid, p_filters jsonb default '{}', p_cursor text default null, p_limit integer default null)
returns jsonb
language plpgsql
stable
set search_path = ''
set plan_cache_mode = force_custom_plan
as $$
declare
  filters jsonb := audit_internal.filters(p_filters, array['scope', 'status']);
  scopes text[] := audit_internal.text_list(filters, 'scope', array['homepage', 'site']);
  statuses text[] := audit_internal.text_list(filters, 'status', array['queued', 'running', 'succeeded', 'failed']);
  page_size integer := audit_internal.page_limit(p_limit);
  binding text;
  anchor_id uuid;
  anchor public.analysis_runs%rowtype;
  result jsonb;
begin
  if not exists (select 1 from public.projects where id = p_project_id) then
    return jsonb_build_object('status', 'not_found');
  end if;
  binding := audit_internal.binding(array['history', p_project_id::text, array_to_string(scopes, ','), array_to_string(statuses, ',')]);
  anchor_id := audit_internal.uuid_anchor(audit_internal.cursor_anchor(p_cursor, 'history', binding));
  if anchor_id is not null then
    select * into anchor from public.analysis_runs where id = anchor_id and project_id = p_project_id;
    if anchor.id is null then
      perform audit_internal.fail('INVALID_CURSOR', 'the cursor row is no longer in this result');
    end if;
  end if;
  with matched as materialized (
    select run.*, audit_internal.run_manifest(run) ->> 'source' as manifest_source from public.analysis_runs as run
    where run.project_id = p_project_id
      and (scopes is null or run.scope = any (scopes)) and (statuses is null or run.status = any (statuses))
  ), page_rows as (
    select matched.*, row_number() over (order by created_at desc, id desc) as position from matched
    where anchor.id is null or (created_at, id) < (anchor.created_at, anchor.id)
    order by created_at desc, id desc limit page_size + 1
  )
  select jsonb_build_object('status', 'ok', 'limit', page_size,
    'total', (select count(*) from matched), 'returned', (select count(*) from page_rows where position <= page_size),
    'has_more', (select count(*) from page_rows) > page_size,
    'next_cursor', case when (select count(*) from page_rows) > page_size then audit_internal.cursor_encode('history', binding,
      (select id::text from page_rows where position = page_size)) end,
    'items', coalesce((select jsonb_agg(jsonb_build_object('id', run.id, 'scope', run.scope, 'status', run.status, 'stage', run.stage,
      'error_code', run.error_code, 'error_message', run.error_message, 'partial', run.partial, 'pages_total', run.pages_total,
      'pages_done', run.pages_done, 'findings_count', run.findings_count, 'created_at', run.created_at, 'started_at', run.started_at,
      'finished_at', run.finished_at, 'requested_by', run.requested_by,
      'engine_version', run.engine_version, 'rule_manifest_source', run.manifest_source,
      'summary', case when summary.run_id is null then null else jsonb_build_object('pages_fetched', summary.pages_fetched,
        'pages_failed', summary.pages_failed, 'pages_skipped', summary.pages_skipped,
        'skipped_by_reason', summary.crawl_limitations -> 'skipped_by_reason',
        'findings_total', summary.findings_total, 'page_findings', summary.page_findings,
        'site_findings_stored', summary.site_findings_stored, 'site_findings_omitted', summary.site_findings_omitted,
        'limitations_total', summary.limitations_total) end) order by run.position)
      from page_rows as run left join public.analysis_run_summaries as summary on summary.run_id = run.id
      where run.position <= page_size), '[]'::jsonb))
  into result;
  return result;
end;
$$;
