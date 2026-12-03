-- M4.6 (part 2): rule-specific reassessment for historical comparisons.
--
-- audit_internal.reassessment answers, for one finding of run A: did run B observe the same subject with
-- the evidence that rule needs? It returns 'ok:<basis>' when B reassessed it, otherwise the reason it
-- could not (never a guess). Used both ways: a finding only in the older run is resolved only on 'ok';
-- a finding only in the newer run is new only when the older run could have observed it ('ok').
-- Invoker functions: every lookup runs under the caller's row-level security. Page rules are decided by one
-- expression (set-based in audit_compare); site rules by site_reassessment (a few hundred calls at most).

-- The page of run p_run_id with this URL key (normalized URL, or URL for homepage pages).
create function audit_internal.page_by_key(p_run_id uuid, p_key text)
returns public.analysis_pages
language sql
stable
set search_path = ''
as $$
  select page.* from public.analysis_pages as page
  where page.run_id = p_run_id and (page.normalized_url = p_key or (page.normalized_url is null and page.url = p_key))
  limit 1;
$$;

-- Why a page cannot support a rule needing these signal families, or null when it can.
-- Inlinable (no SET clause; only pg_catalog built-ins): it is evaluated once per compared finding.
create function audit_internal.page_gap(p_page public.analysis_pages, p_signals text[])
returns text
language sql
immutable
as $$
  select case
    when p_page.id is null then 'page_not_crawled'
    when p_page.fetch_status = 'failed' then 'page_failed'
    when p_page.http_status is null or p_page.http_status not between 200 and 299 then 'page_not_2xx'
    when exists (select 1 from unnest(p_signals) as family where (p_page.signal_status ->> family) is distinct from 'collected')
      then 'signal_incomplete'
    when 'content' = any (p_signals) and (p_page.content_stats ->> 'word_count_source') is distinct from 'html' then 'signal_incomplete'
  end;
$$;

-- URL keys of the pages a finding lists (analysis_finding_pages), or its own page.
create function audit_internal.finding_page_keys(p_finding_id uuid)
returns text[]
language sql
stable
set search_path = ''
as $$
  select coalesce(array_agg(distinct coalesce(page.normalized_url, page.url)), '{}')
  from public.analysis_finding_pages as affected
  join public.analysis_pages as page on page.id = affected.page_id
  where affected.finding_id = p_finding_id;
$$;

create function audit_internal.subject_hash(p_subject text)
returns bytea
language sql
immutable
set search_path = ''
as $$
  select case when p_subject ~ '^[a-z]+:[0-9a-f]{64}$' then decode(substring(p_subject from '([0-9a-f]{64})$'), 'hex') end;
$$;

-- The destination (by URL hash) is known available in run p_run_id: a crawled page that answered 2xx
-- without a confirmed availability problem, or a link check with one of the accepted outcomes.
create function audit_internal.destination_available(p_run_id uuid, p_hash bytea, p_ok_outcomes text[], p_page_ok boolean)
returns boolean
language sql
stable
set search_path = ''
as $$
  select (p_page_ok and exists (
      select 1 from public.analysis_pages as page
      where page.run_id = p_run_id and page.url_hash = p_hash and page.fetch_status = 'fetched'
        and page.http_status between 200 and 299
        and not exists (select 1 from public.analysis_findings as finding
                        where finding.run_id = p_run_id and finding.page_id = page.id and finding.category = 'availability'
                          and finding.attribution = 'website')))
    or exists (select 1 from public.analysis_url_checks as checked
               where checked.run_id = p_run_id and checked.url_hash = p_hash and checked.outcome = any (p_ok_outcomes));
$$;

-- Pages of run p_run_id with one of these URL keys (one indexed query for all keys). Inlinable (no SET
-- clause, names qualified) so the planner sees the run filter instead of an opaque function scan.
create function audit_internal.pages_by_keys(p_run_id uuid, p_keys text[])
returns setof public.analysis_pages
language sql
stable
as $$
  select page.* from public.analysis_pages as page
  where page.run_id = p_run_id
    and (page.normalized_url = any (p_keys) or (page.normalized_url is null and page.url = any (p_keys)));
$$;

-- Every one of these URL keys has a page in run p_run_id that supports the signal families (page_gap null).
create function audit_internal.keys_reassessed(p_run_id uuid, p_keys text[], p_signals text[])
returns boolean
language sql
stable
set search_path = ''
as $$
  select cardinality(p_keys) > 0 and (select count(distinct coalesce(page.normalized_url, page.url))
    from audit_internal.pages_by_keys(p_run_id, p_keys) as page
    where audit_internal.page_gap(page, p_signals) is null) = cardinality(p_keys);
$$;

-- Every page that linked to the destination in the finding's run (p_keys, computed once by the caller) was
-- reassessed in run p_run_id (fetched, 2xx, links collected) and none of them links to it any more.
create function audit_internal.links_removed(p_keys text[], p_run_id uuid, p_hash bytea)
returns boolean
language sql
stable
set search_path = ''
as $$
  select audit_internal.keys_reassessed(p_run_id, p_keys, '{links}')
    and not exists (select 1 from audit_internal.pages_by_keys(p_run_id, p_keys) as page
                    join public.analysis_page_links as link on link.page_id = page.id and link.to_url_hash = p_hash);
$$;

-- Site rules (kinds group, link, robots, canonical, hreflang, pair, orphan), after the manifest and extractor
-- checks of audit_internal.reassessment. p_coverage is the other run's coverage entry for the rule.
create function audit_internal.site_reassessment(
  p_finding_id uuid, p_rule audit_internal.rule_evidence, p_subject text, p_page_key text,
  p_other public.analysis_runs, p_coverage jsonb
)
returns text
language plpgsql
stable
set search_path = ''
set plan_cache_mode = force_custom_plan
as $$
declare
  rule audit_internal.rule_evidence := p_rule;
  page public.analysis_pages%rowtype;
  hash bytea;
  gap text;
  keys text[];
begin
  -- Absent from the other run means nothing unless that run evaluated the rule and stored every finding it
  -- detected (a finding dropped by the 1,000-finding limit is not a resolution).
  if p_coverage ->> 'status' is distinct from 'evaluated' then
    return case when rule.kind = 'orphan' then 'orphan_coverage_insufficient' else 'rule_not_evaluated' end;
  end if;
  if coalesce((p_coverage -> 'skipped' ->> 'finding_limit')::integer, 0) > 0 then
    return 'finding_limit';
  end if;

  case rule.kind
    when 'group' then
      keys := audit_internal.finding_page_keys(p_finding_id);
      if cardinality(keys) < 2 then
        return 'affected_pages_unknown';
      end if;
      if not audit_internal.keys_reassessed(p_other.id, keys, rule.signals) then
        return 'affected_pages_not_reassessed';
      end if;
      -- A group whose membership changed (same rule, two or more shared pages) is not a resolution.
      if exists (select 1 from audit_internal.pages_by_keys(p_other.id, keys) as other_page
                 join public.analysis_finding_pages as affected on affected.page_id = other_page.id
                 join public.analysis_findings as other_finding on other_finding.id = affected.finding_id
                 where other_finding.run_id = p_other.id and other_finding.rule_id = rule.rule_id
                 group by other_finding.id having count(*) >= 2) then
        return 'group_changed';
      end if;
      return 'ok:group_members_reassessed';
    when 'link', 'robots' then
      hash := audit_internal.subject_hash(p_subject);
      if hash is null then
        return 'subject_unrecognized';
      end if;
      if rule.kind = 'link' and audit_internal.destination_available(p_other.id, hash, rule.ok_outcomes, rule.page_ok) then
        return 'ok:destination_available';
      end if;
      if rule.kind = 'robots' and (
        exists (select 1 from public.analysis_crawl_urls as crawl where crawl.run_id = p_other.id and crawl.url_hash = hash
                and crawl.skip_reason is distinct from 'robots')
        or exists (select 1 from public.analysis_url_checks as checked where checked.run_id = p_other.id and checked.url_hash = hash
                   and checked.outcome in ('reachable', 'redirected', 'confirmed_broken', 'access_restricted'))) then
        return 'ok:robots_allows_destination';
      end if;
      if audit_internal.links_removed(audit_internal.finding_page_keys(p_finding_id), p_other.id, hash) then
        return 'ok:links_removed';
      end if;
      return 'destination_not_reassessed';
    when 'canonical' then
      hash := audit_internal.subject_hash(p_subject);
      if hash is null then
        return 'subject_unrecognized';
      end if;
      page := audit_internal.page_by_key(p_other.id, p_page_key);
      gap := audit_internal.page_gap(page, rule.signals);
      if gap is not null then
        return gap;
      end if;
      -- canonical_kind is decided on normalized URLs, so missing / self reliably mean the page no longer
      -- declares another page. canonical_url is stored as declared while the subject hashes its normalized
      -- form: a different declared string can still name the same destination, so it proves nothing.
      if page.canonical_kind in ('missing', 'self') then
        return 'ok:declaration_changed';
      end if;
      if audit_internal.destination_available(p_other.id, hash, rule.ok_outcomes, rule.page_ok) then
        return 'ok:destination_available';
      end if;
      if page.canonical_kind = 'other' and (sha256(convert_to(page.canonical_url, 'UTF8')) = hash
        or page.canonical_url = (select origin_page.canonical_url from public.analysis_findings as origin_finding
                                 join public.analysis_pages as origin_page on origin_page.id = origin_finding.page_id
                                 where origin_finding.id = p_finding_id)) then
        return 'destination_not_reassessed';
      end if;
      return 'declaration_unverifiable';
    when 'hreflang' then
      hash := audit_internal.subject_hash(p_subject);
      if hash is null then
        return 'subject_unrecognized';
      end if;
      page := audit_internal.page_by_key(p_other.id, p_page_key);
      gap := audit_internal.page_gap(page, rule.signals);
      if gap is not null then
        return gap;
      end if;
      if coalesce(page.content_stats -> 'truncated_fields', '[]'::jsonb) ? 'hreflang' then
        return 'signal_incomplete';
      end if;
      if coalesce(jsonb_array_length(page.hreflang), 0) = 0 then
        return 'ok:declaration_changed';
      end if;
      if audit_internal.destination_available(p_other.id, hash, rule.ok_outcomes, rule.page_ok) then
        return 'ok:destination_available';
      end if;
      -- hreflang targets are stored as declared, not normalized: a declaration is only known to be gone when
      -- no alternates remain. One that still hashes to the subject is the same destination, not reassessed.
      if exists (select 1 from jsonb_array_elements(page.hreflang) as alternate
                 where sha256(convert_to(alternate ->> 'href', 'UTF8')) = hash) then
        return 'destination_not_reassessed';
      end if;
      return 'declaration_unverifiable';
    when 'pair' then
      keys := audit_internal.finding_page_keys(p_finding_id);
      if cardinality(keys) < 2 then
        return 'affected_pages_unknown';
      end if;
      if not audit_internal.keys_reassessed(p_other.id, keys, rule.signals)
        or exists (select 1 from audit_internal.pages_by_keys(p_other.id, keys) as other_page
                   where coalesce(other_page.content_stats -> 'truncated_fields', '[]'::jsonb) ? 'hreflang') then
        return 'affected_pages_not_reassessed';
      end if;
      return 'ok:both_pages_reassessed';
    when 'orphan' then
      gap := audit_internal.page_gap(audit_internal.page_by_key(p_other.id, p_page_key), '{}');
      return coalesce(gap, 'ok:orphan_rule_evaluated');
    else
      return 'no_reassessment_rule';
  end case;
end;
$$;

-- Entry point. Manifest, homepage and page-rule checks are one expression over the other run's page with the
-- same URL key (p_page, joined by the caller; null when that run has no such page), so a comparison evaluates
-- them set-based; site rules go to site_reassessment. Inlinable: no SET clause, names qualified.
create function audit_internal.reassessment(
  p_finding_id uuid, p_rule_id text, p_rule_version integer, p_subject text, p_page_key text,
  p_other public.analysis_runs, p_other_manifest jsonb, p_extractor_same boolean,
  p_rule audit_internal.rule_evidence, p_page public.analysis_pages, p_coverage jsonb
)
returns text
language sql
stable
as $$
  select case
    when p_other_manifest is null then 'rule_version_unknown'
    when (p_other_manifest -> 'rules' ->> p_rule_id) is null then 'rule_not_executed'
    when (p_other_manifest -> 'rules' ->> p_rule_id)::integer <> p_rule_version then 'rule_version_changed'
    -- The homepage engine evaluates all twelve rules for every saved page snapshot. Its status rule needs an
    -- observed status: an unknown status yields no finding, which is not a resolution.
    when p_other.scope = 'homepage' then case
      when p_page.id is null then 'page_not_assessed'
      when p_rule_id = 'availability.http_error' and p_page.http_status is null then 'status_unknown'
      else 'ok:page_reassessed' end
    when p_rule.rule_id is null then 'no_reassessment_rule'
    when p_rule.extractor_sensitive and not p_extractor_same then 'extractor_changed'
    when p_rule.kind = 'page_status' then case
      when p_page.id is null then 'page_not_crawled'
      when p_page.fetch_status = 'failed' then 'page_failed'
      when p_page.http_status is null then 'status_unknown'
      else 'ok:status_observed' end
    when p_rule.kind = 'page_fetch' then case
      when p_page.id is null then 'page_not_crawled'
      when p_page.fetch_status = 'fetched' then 'ok:page_fetched'
      else 'page_failed' end
    when p_rule.kind in ('page_signals', 'page_sitemap') then coalesce(audit_internal.page_gap(p_page, p_rule.signals),
      case when p_rule.kind = 'page_sitemap' and p_other.sitemap_truncated then 'sitemap_incomplete' end,
      'ok:signals_collected')
    else audit_internal.site_reassessment(p_finding_id, p_rule, p_subject, p_page_key, p_other, p_coverage)
  end;
$$;
