-- M4.6 (part 5): historical comparison of two runs of one project; grants for all audit functions.
--
-- The base run must be the older one. Classes (per finding fingerprint = sha256(rule | page url | subject)):
--   persistent          in both runs with the same rule version
--   rule_changed        in both runs, different rule versions (never new or resolved)
--   resolved            only in the base run, and the compared run reassessed it ('ok:' basis)
--   not_reassessed      only in the base run, without that evidence (reason)
--   new                 only in the compared run, and the base run could have observed it ('ok:' basis)
--   not_comparable_new  only in the compared run, without that evidence (reason)

create function public.audit_compare(
  p_project_id uuid, p_base_run_id uuid, p_run_id uuid, p_filters jsonb default '{}', p_cursor text default null,
  p_limit integer default null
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
  filters jsonb := audit_internal.filters(p_filters, array['class', 'severity', 'category']);
  classes text[] := audit_internal.text_list(filters, 'class',
    array['new', 'not_comparable_new', 'persistent', 'rule_changed', 'resolved', 'not_reassessed']);
  severities text[] := audit_internal.text_list(filters, 'severity', array['critical', 'high', 'medium', 'low']);
  categories text[] := audit_internal.text_list(filters, 'category', array['availability', 'metadata', 'headings', 'links',
    'content', 'indexability', 'canonical', 'structured_data', 'international']);
  page_size integer := audit_internal.page_limit(p_limit);
  base_manifest jsonb;
  run_manifest jsonb;
  extractor_same boolean;
  base_coverage jsonb;
  run_coverage jsonb;
  binding text;
  anchor text;
  result jsonb;
begin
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
    array_to_string(classes, ','), array_to_string(severities, ','), array_to_string(categories, ',')]);
  anchor := audit_internal.cursor_anchor(p_cursor, 'compare', binding);
  if anchor is not null and anchor !~ '^[0-9a-f]{64}$' then
    perform audit_internal.fail('INVALID_CURSOR', 'malformed cursor');
  end if;

  base_coverage := (select summary.site_rule_coverage from public.analysis_run_summaries as summary where summary.run_id = p_base_run_id);
  run_coverage := (select summary.site_rule_coverage from public.analysis_run_summaries as summary where summary.run_id = p_run_id);

  -- One pass: findings of both runs paired by fingerprint; for a finding in one run only, the rule's evidence
  -- requirements and the other run's page with the same URL key are joined, so page rules are judged without a
  -- per-finding lookup.
  with run_pages as (
    select page.run_id, coalesce(page.normalized_url, page.url) as page_key, page as page_row
    from public.analysis_pages as page where page.run_id in (p_base_run_id, p_run_id)
  ), base_findings as (
    select finding.id, finding.fingerprint, finding.rule_id, finding.rule_version, finding.subject, finding.severity,
      finding.severity_rank, finding.title, finding.category, finding.scope, page.url as page_url,
      coalesce(page.normalized_url, page.url) as page_key
    from public.analysis_findings as finding left join public.analysis_pages as page on page.id = finding.page_id
    where finding.run_id = p_base_run_id
  ), run_findings as (
    select finding.id, finding.fingerprint, finding.rule_id, finding.rule_version, finding.subject, finding.severity,
      finding.severity_rank, finding.title, finding.category, finding.scope, page.url as page_url,
      coalesce(page.normalized_url, page.url) as page_key
    from public.analysis_findings as finding left join public.analysis_pages as page on page.id = finding.page_id
    where finding.run_id = p_run_id
  ), paired as (
    select coalesce(current.fingerprint, previous.fingerprint) as fingerprint, previous.id as base_finding_id,
      current.id as finding_id, previous.rule_version as base_version, current.rule_version as version,
      coalesce(current.rule_id, previous.rule_id) as rule_id, coalesce(current.severity, previous.severity) as severity,
      coalesce(current.severity_rank, previous.severity_rank) as severity_rank, coalesce(current.title, previous.title) as title,
      coalesce(current.category, previous.category) as category, coalesce(current.scope, previous.scope) as scope,
      coalesce(current.page_url, previous.page_url) as page_url,
      case
        -- A run without a recorded manifest (site runs before M4.6) supports neither "new" nor "resolved".
        when (previous.id is null or current.id is null) and (base_manifest is null or run_manifest is null)
          then 'rule_version_unknown'
        when previous.id is null then audit_internal.reassessment(current.id, current.rule_id, current.rule_version, current.subject,
          current.page_key, base_run, base_manifest, extractor_same, evidence_rule, other_page.page_row,
          base_coverage -> current.rule_id)
        when current.id is null then audit_internal.reassessment(previous.id, previous.rule_id, previous.rule_version, previous.subject,
          previous.page_key, run_row, run_manifest, extractor_same, evidence_rule, other_page.page_row,
          run_coverage -> previous.rule_id)
      end as evidence
    from base_findings as previous full outer join run_findings as current on current.fingerprint = previous.fingerprint
    left join audit_internal.rule_evidence as evidence_rule on evidence_rule.rule_id = coalesce(current.rule_id, previous.rule_id)
    left join run_pages as other_page
      on other_page.run_id = case when previous.id is null then p_base_run_id else p_run_id end
     and other_page.page_key = coalesce(current.page_key, previous.page_key)
  ), classified as materialized (
    select paired.*,
      case
        when base_finding_id is not null and finding_id is not null then
          case when base_version = version then 'persistent' else 'rule_changed' end
        when finding_id is null then case when evidence like 'ok:%' then 'resolved' else 'not_reassessed' end
        else case when evidence like 'ok:%' then 'new' else 'not_comparable_new' end
      end as class
    from paired
  ), ranked as materialized (
    select classified.*, array_position(array['new', 'not_comparable_new', 'persistent', 'rule_changed', 'resolved',
      'not_reassessed'], class) as class_rank, encode(fingerprint, 'hex') as key
    from classified
  ), matched as materialized (
    select * from ranked
    where (classes is null or class = any (classes)) and (severities is null or severity = any (severities))
      and (categories is null or category = any (categories))
  ), anchor_row as (
    select class_rank, severity_rank, title, key from matched where anchor is not null and key = anchor
  ), page_rows as (
    select matched.*, row_number() over (order by class_rank, severity_rank, title, key) as position from matched
    where anchor is null or (class_rank, severity_rank, title, key)
      > (select a.class_rank, a.severity_rank, a.title, a.key from anchor_row as a)
    order by class_rank, severity_rank, title, key limit page_size + 1
  )
  select jsonb_build_object('status', 'ok', 'limit', page_size,
    'anchor_found', anchor is null or exists (select 1 from anchor_row),
    'runs', jsonb_build_object(
      'base', jsonb_build_object('id', base_run.id, 'created_at', base_run.created_at, 'partial', base_run.partial,
        'manifest', base_manifest ->> 'source', 'extractor_version', base_manifest ->> 'extractor_version'),
      'compared', jsonb_build_object('id', run_row.id, 'created_at', run_row.created_at, 'partial', run_row.partial,
        'manifest', run_manifest ->> 'source', 'extractor_version', run_manifest ->> 'extractor_version')),
    'coverage', jsonb_build_object(
      'base_pages', (select count(*) from public.analysis_pages where run_id = p_base_run_id and coalesce(fetch_status, 'fetched') = 'fetched'),
      'compared_pages', (select count(*) from public.analysis_pages where run_id = p_run_id and coalesce(fetch_status, 'fetched') = 'fetched'),
      'base_pages_reassessed', (select count(*) from public.analysis_pages as previous
        where previous.run_id = p_base_run_id and coalesce(previous.fetch_status, 'fetched') = 'fetched'
          and exists (select 1 from public.analysis_pages as current where current.run_id = p_run_id
                      and coalesce(current.fetch_status, 'fetched') = 'fetched'
                      and coalesce(current.normalized_url, current.url) = coalesce(previous.normalized_url, previous.url))),
      'extractor_compatible', extractor_same,
      'limitations', to_jsonb(array_remove(array[
        case when base_manifest is null then 'base_rule_versions_unknown' end,
        case when run_manifest is null then 'compared_rule_versions_unknown' end,
        case when not extractor_same then 'extractor_changed' end,
        case when base_run.partial then 'base_run_partial' end,
        case when run_row.partial then 'compared_run_partial' end], null))),
    'counts', (select jsonb_build_object('total', count(*),
        'by_class', coalesce((select jsonb_object_agg(class, n) from (select class, count(*) as n from ranked group by 1) as c), '{}'),
        'reasons', coalesce((select jsonb_object_agg(evidence, n) from (select evidence, count(*) as n from ranked
          where class in ('not_reassessed', 'not_comparable_new') group by 1) as r), '{}'))
      from ranked),
    'total', (select count(*) from matched), 'returned', (select count(*) from page_rows where position <= page_size),
    'has_more', (select count(*) from page_rows) > page_size,
    'next_cursor', case when (select count(*) from page_rows) > page_size then audit_internal.cursor_encode('compare', binding,
      (select key from page_rows where position = page_size)) end,
    'items', coalesce((select jsonb_agg(jsonb_build_object('fingerprint', key, 'class', class,
      'basis', case when evidence like 'ok:%' then substr(evidence, 4) end,
      'reason', case when class in ('not_reassessed', 'not_comparable_new') then evidence end,
      'rule_id', rule_id, 'base_rule_version', base_version, 'rule_version', version, 'severity', severity, 'category', category,
      'title', title, 'scope', scope, 'page_url', audit_internal.redact_text(page_url),
      'base_finding_id', base_finding_id, 'finding_id', finding_id) order by position)
      from page_rows where position <= page_size), '[]'::jsonb))
  into result;
  if not (result ->> 'anchor_found')::boolean then
    perform audit_internal.fail('INVALID_CURSOR', 'the cursor row is no longer in this result');
  end if;
  return result - 'anchor_found';
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants: new functions are executable by PUBLIC by default; revoke everywhere, grant narrowly.
-- ---------------------------------------------------------------------------

do $$
declare
  fn regprocedure;
begin
  for fn in select p.oid::regprocedure from pg_proc as p join pg_namespace as n on n.oid = p.pronamespace
            where n.nspname = 'audit_internal' loop
    execute format('revoke all on function %s from public, anon', fn);
    execute format('grant execute on function %s to authenticated, service_role', fn);
  end loop;
  for fn in select p.oid::regprocedure from pg_proc as p join pg_namespace as n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.proname like 'audit\_%' loop
    execute format('revoke all on function %s from public, anon', fn);
    execute format('grant execute on function %s to authenticated, service_role', fn);
  end loop;
end;
$$;
