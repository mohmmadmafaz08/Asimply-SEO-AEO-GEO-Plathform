-- M4.6.1 (part 2): comparison evidence corrections, rebuilt on display and derived columns only.
--
-- Defects reproduced on aff82f1 (supabase/tests/audit_compare_test.sql, section "M4.6.1"):
--   * a website-confirmed availability finding was "resolved" by any observed status: provider-only HTTP 200
--     with our own request unchecked, or our own request still answering 404 while the provider saw 500;
--   * an attribution change (website -> provider) was invisible ("persistent");
--   * a robots finding was "resolved" by any frontier row whose skip reason was not robots, including rows the
--     crawler records before any robots check (out_of_scope, non_html);
--   * a twice-confirmed broken link (and canonical / hreflang targets) was "resolved" by a provider-only 200.
-- Further gaps closed in the same review: link removal now needs complete link extraction across the newer run
-- and no remaining link anywhere in it; sitemap-based rules (noindex in sitemap, orphan candidates) never infer
-- removal from a sitemap that may be partially unread: the page must still be known listed in a complete read.
--
-- New class "superseded" (base-run finding replaced by a different failure of the same page: a 404 that is now a
-- 500 or 403 is not a restored page). Items carry base_attribution and attribution; counts carry
-- attribution_changed.
--
-- Pages are read through audit_internal.page_facts (columns browser roles may read after part 3), never as whole
-- rows; page keys are url_key_hash (sha256 of the normalized URL, or of the URL of a homepage page).

alter table audit_internal.rule_evidence add column status_class text
  check (status_class is null or status_class in ('not_found', 'access_restricted', 'rate_limited', 'server_error', 'http_error'));
update audit_internal.rule_evidence set status_class = split_part(rule_id, '.', 2)
where rule_id in ('availability.not_found', 'availability.access_restricted', 'availability.rate_limited', 'availability.server_error',
  'availability.http_error');

-- The signal families a rule needs as a containment object ({"links": "collected", ...}): page_gap tests it with @>
-- instead of a subquery over the array, which keeps page_gap and its callers inlinable (a SubLink prevents inlining;
-- measured: 19,380 non-inlined calls, 1.3 s, in a 300 x 300 comparison).
create function audit_internal.collected_signals(p_signals text[])
returns jsonb
language sql
immutable
parallel safe
set search_path = ''
as $$
  select coalesce(jsonb_object_agg(family, 'collected'), '{}'::jsonb) from unnest(p_signals) as family;
$$;
revoke all on function audit_internal.collected_signals(text[]) from public, anon, authenticated;
alter table audit_internal.rule_evidence
  add column signals_required jsonb generated always as (audit_internal.collected_signals(signals)) stored;

-- The statuses each HTTP-status rule reports (crawl/rules/http-status.ts).
create function audit_internal.in_status_class(p_class text, p_status integer)
returns boolean
language sql
immutable
as $$
  select p_status is not null and case p_class
    when 'not_found' then p_status in (404, 410)
    when 'access_restricted' then p_status in (401, 403)
    when 'rate_limited' then p_status = 429
    when 'server_error' then p_status between 500 and 599
    when 'http_error' then p_status between 400 and 499 and p_status not in (401, 403, 404, 410, 429)
    else false end;
$$;

drop function audit_internal.reassessment(uuid, text, integer, text, text, public.analysis_runs, jsonb, boolean,
  audit_internal.rule_evidence, public.analysis_pages, jsonb);
drop function audit_internal.site_reassessment(uuid, audit_internal.rule_evidence, text, text, public.analysis_runs, jsonb);
drop function audit_internal.links_removed(text[], uuid, bytea);
drop function audit_internal.keys_reassessed(uuid, text[], text[]);
drop function audit_internal.pages_by_keys(uuid, text[]);
drop function audit_internal.destination_available(uuid, bytea, text[], boolean);
drop function audit_internal.finding_page_keys(uuid);
drop function audit_internal.page_gap(public.analysis_pages, text[]);
drop function audit_internal.page_by_key(uuid, text);

-- What a comparison may know about a page: no URL, only keys, statuses and signal states.
create type audit_internal.page_facts as (
  id uuid, run_id uuid, url_key_hash bytea, url_hash bytea, fetch_status text, http_status integer, own_http_status integer,
  signal_status jsonb, content_stats jsonb, canonical_kind text, canonical_hash bytea, hreflang_hashes bytea[]
);

-- Pages of run p_run_id with these URL keys (inlinable).
create function audit_internal.facts_of(p_run_id uuid, p_keys bytea[])
returns setof audit_internal.page_facts
language sql
stable
as $$
  select page.id, page.run_id, page.url_key_hash, page.url_hash, page.fetch_status, page.http_status, page.own_http_status,
    page.signal_status, page.content_stats, page.canonical_kind, page.canonical_hash, page.hreflang_hashes
  from public.analysis_pages as page
  where page.run_id = p_run_id and page.url_key_hash = any (p_keys);
$$;

-- Why a page cannot support a rule needing these signal families (rule_evidence.signals_required), or null when it
-- can. Inlinable: one expression, no subquery.
create function audit_internal.page_gap(p_page audit_internal.page_facts, p_required jsonb)
returns text
language sql
immutable
as $$
  select case
    when p_page.id is null then 'page_not_crawled'
    when p_page.fetch_status = 'failed' then 'page_failed'
    when p_page.http_status is null or p_page.http_status not between 200 and 299 then 'page_not_2xx'
    when p_required <> '{}'::jsonb and not coalesce(p_page.signal_status @> p_required, false) then 'signal_incomplete'
    when p_required ? 'content' and (p_page.content_stats ->> 'word_count_source') is distinct from 'html' then 'signal_incomplete'
  end;
$$;

-- The page is known listed in a sitemap read in run p_run_id. Failed sitemap files are not recorded, so a page that
-- is not marked listed may still be listed: "removed from the sitemap" is never inferred from its absence.
create function audit_internal.sitemap_listed(p_run public.analysis_runs, p_hash bytea)
returns boolean
language sql
stable
set search_path = ''
as $$
  select not coalesce(p_run.sitemap_truncated, false) and exists (
    select 1 from public.analysis_crawl_urls as crawl where crawl.run_id = p_run.id and crawl.url_hash = p_hash and crawl.in_sitemap);
$$;

-- Availability evidence for an HTTP-status finding of class p_class and attribution p_attribution, from the other run's
-- page. 'ok:' restored; 'changed:' a different failure replaced it; anything else is a reason the evidence is missing.
-- A website-attributed finding was confirmed by our own request, so restoring it needs our own request too; the
-- provider's status must agree (a contradiction stays unresolved).
create function audit_internal.status_evidence(p_page audit_internal.page_facts, p_class text, p_attribution text)
returns text
language sql
immutable
as $$
  select case
    when p_page.id is null then 'page_not_crawled'
    when p_page.fetch_status = 'failed' then 'page_failed'
    when audit_internal.in_status_class(p_class, p_page.http_status) or audit_internal.in_status_class(p_class, p_page.own_http_status)
      then 'status_still_observed'
    when p_attribution = 'website' and p_page.own_http_status is null then 'own_status_not_checked'
    when p_page.http_status is null then 'status_unknown'
    when p_page.http_status >= 400 or coalesce(p_page.own_http_status, 0) >= 400 then 'changed:different_failure'
    when p_attribution = 'website' then 'ok:availability_restored_confirmed'
    else 'ok:availability_restored'
  end;
$$;

-- availability.fetch_failed: the page fetched; a website-attributed failure also needs our own request to answer.
create function audit_internal.fetch_evidence(p_page audit_internal.page_facts, p_attribution text)
returns text
language sql
immutable
as $$
  select case
    when p_page.id is null then 'page_not_crawled'
    when p_page.fetch_status = 'failed' then 'page_failed'
    when p_attribution = 'website' and p_page.own_http_status is null then 'own_status_not_checked'
    when coalesce(p_page.http_status, 0) >= 400 or coalesce(p_page.own_http_status, 0) >= 400 then 'changed:different_failure'
    when p_page.http_status is null then 'status_unknown'
    else 'ok:page_fetched'
  end;
$$;

-- URL keys of the pages a finding lists (analysis_finding_pages).
create function audit_internal.finding_page_keys(p_finding_id uuid)
returns bytea[]
language sql
stable
set search_path = ''
as $$
  select coalesce(array_agg(distinct page.url_key_hash), '{}')
  from public.analysis_finding_pages as affected
  join public.analysis_pages as page on page.id = affected.page_id
  where affected.finding_id = p_finding_id;
$$;

create function audit_internal.keys_reassessed(p_run_id uuid, p_keys bytea[], p_required jsonb)
returns boolean
language sql
stable
set search_path = ''
as $$
  select cardinality(p_keys) > 0 and (select count(distinct page.url_key_hash) from audit_internal.facts_of(p_run_id, p_keys) as page
    where audit_internal.page_gap(page, p_required) is null) = cardinality(p_keys);
$$;

-- The destination is known available in the run: a link check with an accepted outcome (our own requests), or a crawled
-- page that both the provider and our own request saw answer 2xx, without a website availability finding.
create function audit_internal.destination_available(p_run_id uuid, p_hash bytea, p_ok_outcomes text[], p_page_ok boolean)
returns boolean
language sql
stable
set search_path = ''
as $$
  select (p_page_ok and exists (
      select 1 from public.analysis_pages as page
      where page.run_id = p_run_id and page.url_hash = p_hash and page.fetch_status = 'fetched'
        and page.http_status between 200 and 299 and page.own_http_status between 200 and 299
        and not exists (select 1 from public.analysis_findings as finding
                        where finding.run_id = p_run_id and finding.page_id = page.id and finding.category = 'availability'
                          and finding.attribution = 'website')))
    or exists (select 1 from public.analysis_url_checks as checked
               where checked.run_id = p_run_id and checked.url_hash = p_hash and checked.outcome = any (p_ok_outcomes));
$$;

-- The run's link coverage is complete: not partial, and every fetched 2xx page's links collected (computed once per
-- comparison and passed to links_removed).
create function audit_internal.link_coverage_complete(p_run public.analysis_runs)
returns boolean
language sql
stable
set search_path = ''
as $$
  select not p_run.partial and not exists (select 1 from public.analysis_pages as page
    where page.run_id = p_run.id and page.fetch_status = 'fetched' and page.http_status between 200 and 299
      and (page.signal_status ->> 'links') is distinct from 'collected');
$$;

-- Links to the destination removed across the run: every page that linked to it in the finding's run reassessed with
-- complete links, no page of the run links to it, and the run's link coverage complete.
-- 'ok:links_removed' or the reason it cannot be established.
create function audit_internal.links_removed(p_keys bytea[], p_run_id uuid, p_hash bytea, p_links_complete boolean)
returns text
language sql
stable
set search_path = ''
as $$
  select case
    when not audit_internal.keys_reassessed(p_run_id, p_keys, '{"links": "collected"}') then 'referring_pages_not_reassessed'
    when exists (select 1 from public.analysis_page_links as link where link.run_id = p_run_id and link.to_url_hash = p_hash) then 'still_linked'
    when not p_links_complete then 'link_coverage_incomplete'
    else 'ok:links_removed'
  end;
$$;

-- The destination passed the robots policy in the run. Only frontier states that exist after a robots check count
-- (crawl/discovery.ts classifies robots before a row becomes pending; page-step.ts re-checks robots before fetching):
-- pending and leased rows (eligible at discovery), fetched and failed rows (allowed at claim), and rows skipped from
-- pending or leased (limit, budget, provider_unavailable, time_limit, step_limit, not_completed, lease_expired).
-- Never: robots, out_of_scope and non_html (also recorded at discovery before any robots check), duplicate_redirect
-- (redirect targets are recorded without a check), depth, and a seed that was never claimed (the seed's row is
-- created before discovery). A conclusive link check also counts: link checks evaluate robots before sending.
create function audit_internal.robots_allowed(p_run_id uuid, p_hash bytea)
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (select 1 from public.analysis_crawl_urls as crawl
                 where crawl.run_id = p_run_id and crawl.url_hash = p_hash
                   and (crawl.status in ('fetched', 'failed')
                     or (crawl.source <> 'seed' and (crawl.status in ('pending', 'leased')
                       or (crawl.status = 'skipped' and crawl.skip_reason in ('limit', 'budget', 'provider_unavailable', 'time_limit',
                         'step_limit', 'not_completed', 'lease_expired'))))))
    or exists (select 1 from public.analysis_url_checks as checked
               where checked.run_id = p_run_id and checked.url_hash = p_hash
                 and checked.outcome in ('reachable', 'redirected', 'confirmed_broken', 'access_restricted'));
$$;

-- Site rules (kinds group, link, robots, canonical, hreflang, pair, orphan).
create function audit_internal.site_reassessment(
  p_finding_id uuid, p_rule audit_internal.rule_evidence, p_subject text, p_page_key bytea,
  p_other public.analysis_runs, p_coverage jsonb, p_links_complete boolean
)
returns text
language plpgsql
stable
set search_path = ''
set plan_cache_mode = force_custom_plan
as $$
declare
  rule audit_internal.rule_evidence := p_rule;
  page audit_internal.page_facts;
  hash bytea;
  gap text;
  keys bytea[];
  removed text;
begin
  -- Absent from the other run means nothing unless that run evaluated the rule and stored every finding it
  -- detected (a finding dropped by the 1,000-finding limit is not a resolution).
  if p_coverage ->> 'status' is distinct from 'evaluated' then
    return case when rule.kind = 'orphan' then 'orphan_coverage_insufficient' else 'rule_not_evaluated' end;
  end if;
  if coalesce((p_coverage -> 'skipped' ->> 'finding_limit')::integer, 0) > 0 then
    return 'finding_limit';
  end if;
  if rule.kind in ('canonical', 'hreflang', 'orphan') then
    select * into page from audit_internal.facts_of(p_other.id, array[p_page_key]) limit 1;
  end if;

  case rule.kind
    when 'group' then
      keys := audit_internal.finding_page_keys(p_finding_id);
      if cardinality(keys) < 2 then
        return 'affected_pages_unknown';
      end if;
      if not audit_internal.keys_reassessed(p_other.id, keys, rule.signals_required) then
        return 'affected_pages_not_reassessed';
      end if;
      -- A group whose membership changed (same rule, two or more shared pages) is not a resolution.
      if exists (select 1 from audit_internal.facts_of(p_other.id, keys) as other_page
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
      if rule.kind = 'robots' and audit_internal.robots_allowed(p_other.id, hash) then
        return 'ok:robots_allows_destination';
      end if;
      removed := audit_internal.links_removed(audit_internal.finding_page_keys(p_finding_id), p_other.id, hash, p_links_complete);
      if removed like 'ok:%' then
        return removed;
      end if;
      if rule.kind = 'robots' then
        return 'robots_not_evaluated';
      end if;
      return case when removed = 'link_coverage_incomplete' then removed else 'destination_not_reassessed' end;
    when 'canonical' then
      hash := audit_internal.subject_hash(p_subject);
      if hash is null then
        return 'subject_unrecognized';
      end if;
      gap := audit_internal.page_gap(page, rule.signals_required);
      if gap is not null then
        return gap;
      end if;
      -- canonical_kind is decided on normalized URLs, so missing / self reliably mean the page no longer declares
      -- another page; canonical_hash hashes the declaration as written, so a different hash proves nothing.
      if page.canonical_kind in ('missing', 'self') then
        return 'ok:declaration_changed';
      end if;
      if audit_internal.destination_available(p_other.id, hash, rule.ok_outcomes, rule.page_ok) then
        return 'ok:destination_available';
      end if;
      if page.canonical_kind = 'other' and (page.canonical_hash = hash
        or page.canonical_hash = (select origin_page.canonical_hash from public.analysis_findings as origin_finding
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
      gap := audit_internal.page_gap(page, rule.signals_required);
      if gap is not null then
        return gap;
      end if;
      if coalesce(page.content_stats -> 'truncated_fields', '[]'::jsonb) ? 'hreflang' then
        return 'signal_incomplete';
      end if;
      if coalesce(cardinality(page.hreflang_hashes), 0) = 0 then
        return 'ok:declaration_changed';
      end if;
      if audit_internal.destination_available(p_other.id, hash, rule.ok_outcomes, rule.page_ok) then
        return 'ok:destination_available';
      end if;
      if hash = any (page.hreflang_hashes) then
        return 'destination_not_reassessed';
      end if;
      return 'declaration_unverifiable';
    when 'pair' then
      keys := audit_internal.finding_page_keys(p_finding_id);
      if cardinality(keys) < 2 then
        return 'affected_pages_unknown';
      end if;
      if not audit_internal.keys_reassessed(p_other.id, keys, rule.signals_required)
        or exists (select 1 from audit_internal.facts_of(p_other.id, keys) as other_page
                   where coalesce(other_page.content_stats -> 'truncated_fields', '[]'::jsonb) ? 'hreflang') then
        return 'affected_pages_not_reassessed';
      end if;
      return 'ok:both_pages_reassessed';
    when 'orphan' then
      -- A candidate disappears when the page gained links or left the sitemap; the latter cannot be told apart from
      -- a sitemap file that failed this time, so the page must still be known listed.
      gap := audit_internal.page_gap(page, '{}');
      if gap is not null then
        return gap;
      end if;
      if not audit_internal.sitemap_listed(p_other, page.url_hash) then
        return 'sitemap_membership_unverifiable';
      end if;
      return 'ok:orphan_rule_evaluated';
    else
      return 'no_reassessment_rule';
  end case;
end;
$$;

-- Entry point (inlinable): manifest, homepage, status, fetch and page-signal rules in one expression over the other
-- run's page with the same key (p_page; null fields when that run has no such page); site rules go to
-- site_reassessment. p_attribution is the attribution of the finding being reassessed.
create function audit_internal.reassessment(
  p_finding_id uuid, p_rule_id text, p_rule_version integer, p_subject text, p_page_key bytea, p_attribution text,
  p_other public.analysis_runs, p_other_manifest jsonb, p_extractor_same boolean,
  p_rule audit_internal.rule_evidence, p_page audit_internal.page_facts, p_coverage jsonb, p_links_complete boolean
)
returns text
language sql
stable
as $$
  select case
    when p_other_manifest is null then 'rule_version_unknown'
    when (p_other_manifest -> 'rules' ->> p_rule_id) is null then 'rule_not_executed'
    when (p_other_manifest -> 'rules' ->> p_rule_id)::integer <> p_rule_version then 'rule_version_changed'
    -- The homepage engine (M2) evaluates all twelve rules on each snapshot from the provider's response only; its
    -- status rule needs an observed status (an unknown status yields no finding, which is not a resolution).
    when p_other.scope = 'homepage' then case
      when p_page.id is null then 'page_not_assessed'
      when p_rule_id = 'availability.http_error' and p_page.http_status is null then 'status_unknown'
      else 'ok:page_reassessed' end
    when p_rule.rule_id is null then 'no_reassessment_rule'
    when p_rule.extractor_sensitive and not p_extractor_same then 'extractor_changed'
    when p_rule.kind = 'page_status' then audit_internal.status_evidence(p_page, p_rule.status_class, p_attribution)
    when p_rule.kind = 'page_fetch' then audit_internal.fetch_evidence(p_page, p_attribution)
    when p_rule.kind = 'page_signals' then coalesce(audit_internal.page_gap(p_page, p_rule.signals_required), 'ok:signals_collected')
    -- Sitemap membership: the page must be known listed in a complete read (sitemap_listed); never inferred removed.
    -- (A function call, not a subquery: a SubLink here would stop this function from being inlined.)
    when p_rule.kind = 'page_sitemap' then coalesce(audit_internal.page_gap(p_page, p_rule.signals_required),
      case when not audit_internal.sitemap_listed(p_other, p_page.url_hash) then 'sitemap_membership_unverifiable' end,
      'ok:listed_and_reassessed')
    else audit_internal.site_reassessment(p_finding_id, p_rule, p_subject, p_page_key, p_other, p_coverage, p_links_complete)
  end;
$$;

drop function public.audit_compare(uuid, uuid, uuid, jsonb, text, integer);

-- Historical comparison of an older (base) and a newer run of one project.
--   persistent          in both runs, same rule version (attribution changes are reported on the item and counted)
--   rule_changed        in both runs, different rule versions (never new or resolved)
--   resolved            only in the base run; the newer run has the evidence that rule needs ('ok:' basis)
--   superseded          only in the base run; the newer run shows a different failure of the same page
--   not_reassessed      only in the base run, without that evidence (reason)
--   new                 only in the newer run; the base run could have observed it (same requirements)
--   not_comparable_new  only in the newer run, without that evidence (reason)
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
    array['new', 'not_comparable_new', 'persistent', 'rule_changed', 'resolved', 'superseded', 'not_reassessed']);
  severities text[] := audit_internal.text_list(filters, 'severity', array['critical', 'high', 'medium', 'low']);
  categories text[] := audit_internal.text_list(filters, 'category', array['availability', 'metadata', 'headings', 'links',
    'content', 'indexability', 'canonical', 'structured_data', 'international']);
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
  base_links_complete := audit_internal.link_coverage_complete(base_run);
  run_links_complete := audit_internal.link_coverage_complete(run_row);

  with run_pages as (
    select page.run_id, page.url_key_hash as page_key,
      row(page.id, page.run_id, page.url_key_hash, page.url_hash, page.fetch_status, page.http_status, page.own_http_status,
        page.signal_status, page.content_stats, page.canonical_kind, page.canonical_hash, page.hreflang_hashes)::audit_internal.page_facts as page_row
    from public.analysis_pages as page where page.run_id in (p_base_run_id, p_run_id)
  ), base_findings as (
    select finding.id, finding.fingerprint, finding.rule_id, finding.rule_version, finding.subject, finding.severity,
      finding.severity_rank, finding.title, finding.category, finding.scope, finding.attribution, page.url_display as page_url,
      page.url_key_hash as page_key
    from public.analysis_findings as finding left join public.analysis_pages as page on page.id = finding.page_id
    where finding.run_id = p_base_run_id
  ), run_findings as (
    select finding.id, finding.fingerprint, finding.rule_id, finding.rule_version, finding.subject, finding.severity,
      finding.severity_rank, finding.title, finding.category, finding.scope, finding.attribution, page.url_display as page_url,
      page.url_key_hash as page_key
    from public.analysis_findings as finding left join public.analysis_pages as page on page.id = finding.page_id
    where finding.run_id = p_run_id
  ), paired as (
    select coalesce(current.fingerprint, previous.fingerprint) as fingerprint, previous.id as base_finding_id,
      current.id as finding_id, previous.rule_version as base_version, current.rule_version as version,
      previous.attribution as base_attribution, current.attribution as attribution,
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
  ), classified as materialized (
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
  ), ranked as materialized (
    select classified.*, array_position(array['new', 'not_comparable_new', 'persistent', 'rule_changed', 'resolved', 'superseded',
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
                      and coalesce(current.fetch_status, 'fetched') = 'fetched' and current.url_key_hash = previous.url_key_hash)),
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
          where class in ('not_reassessed', 'not_comparable_new') group by 1) as r), '{}'),
        'attribution_changed', count(*) filter (where class = 'persistent' and base_attribution <> attribution))
      from ranked),
    'total', (select count(*) from matched), 'returned', (select count(*) from page_rows where position <= page_size),
    'has_more', (select count(*) from page_rows) > page_size,
    'next_cursor', case when (select count(*) from page_rows) > page_size then audit_internal.cursor_encode('compare', binding,
      (select key from page_rows where position = page_size)) end,
    'items', coalesce((select jsonb_agg(jsonb_build_object('fingerprint', key, 'class', class,
      'basis', case when evidence like 'ok:%' then substr(evidence, 4) when evidence like 'changed:%' then substr(evidence, 9) end,
      'reason', case when class in ('not_reassessed', 'not_comparable_new') then evidence end,
      'rule_id', rule_id, 'base_rule_version', base_version, 'rule_version', version, 'severity', severity, 'category', category,
      'title', title, 'scope', scope, 'page_url', page_url, 'base_attribution', base_attribution, 'attribution', attribution,
      'base_finding_id', base_finding_id, 'finding_id', finding_id) order by position)
      from page_rows where position <= page_size), '[]'::jsonb))
  into result;
  if not (result ->> 'anchor_found')::boolean then
    perform audit_internal.fail('INVALID_CURSOR', 'the cursor row is no longer in this result');
  end if;
  return result - 'anchor_found';
end;
$$;

-- Execute: browser roles call the comparison; the helpers run inside it (invoker) and stay internal.
revoke all on function public.audit_compare(uuid, uuid, uuid, jsonb, text, integer) from public, anon;
grant execute on function public.audit_compare(uuid, uuid, uuid, jsonb, text, integer) to authenticated, service_role;
do $$
declare
  fn regprocedure;
begin
  for fn in select p.oid::regprocedure from pg_proc as p join pg_namespace as n on n.oid = p.pronamespace
            where n.nspname = 'audit_internal'
              and p.proname in ('in_status_class', 'facts_of', 'page_gap', 'sitemap_listed', 'status_evidence', 'fetch_evidence', 'finding_page_keys',
                'keys_reassessed', 'destination_available', 'link_coverage_complete', 'links_removed', 'robots_allowed', 'site_reassessment',
                'reassessment') loop
    execute format('revoke all on function %s from public, anon', fn);
    execute format('grant execute on function %s to authenticated, service_role', fn);
  end loop;
end;
$$;
