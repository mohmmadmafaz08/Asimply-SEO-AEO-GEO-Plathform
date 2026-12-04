-- M4.6.1 final safeguards: masking gaps and reassessment evidence found in the targeted review of ba66e7c.
-- Each defect was reproduced first (supabase/tests/audit_privileges_test.sql and audit_compare_test.sql, sections
-- "M4.6.1 final safeguards").
--
-- Masking (display columns, heuristic; never a guarantee that content is secret-free):
--   * path segments: percent-encoded (also double-encoded) and full-width @, keys of three or more letter-and-digit
--     groups (AB12-CD34-EF56), and letters-only tokens with random case are now masked; malformed encodings are
--     never decoded, so they cannot fail;
--   * free text: relative references (/path, ./path, ../path, name?query) are masked like absolute URLs, in one
--     pass over the text (the previous search-and-replace could leave a longer URL unmasked after masking a shorter
--     one inside it).
-- The stored display columns are recomputed (ALTER COLUMN ... SET EXPRESSION rewrites each table once; no trigger
-- fires and no original column changes).
--
-- Reassessment:
--   * availability (page_status / page_fetch rules) is restored only by 2xx: an informational 1xx, an unresolved 3xx
--     or a 304 from either source is "status_inconclusive", never a restoration;
--   * link coverage is complete only when every page of the run yielded its links: a fetched page answering anything
--     but 2xx (with links collected) or 404 / 410, a failed page, or an in-scope URL left at the depth limit (which
--     "partial" does not count) makes link removal unprovable.

create or replace function audit_internal.mask_segment(p_segment text)
returns text
language plpgsql
immutable
parallel safe
set search_path = ''
as $$
begin
  if p_segment is null or p_segment = '' then
    return p_segment;
  end if;
  if position(';' in p_segment) > 0 then
    -- Matrix parameters (;jsessionid=..., ;token=...) are values: keep only the plain segment before them.
    return audit_internal.mask_segment(split_part(p_segment, ';', 1)) || ';***';
  end if;
  if p_segment like '%@%'
    or p_segment like '%＠%'
    -- Encoded @ (%40, double-encoded %2540) and full-width @ (%EF%BC%A0), matched without decoding.
    or p_segment ~* '%(25)*40'
    or p_segment ~* '%(25)*ef%(25)*bc%(25)*a0'
    or p_segment ~ '^[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}$'
    or p_segment ~* '^[0-9a-f]{32,}$'
    or p_segment ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    or p_segment ~ '[0-9]{12,}'
    or (length(p_segment) >= 20 and p_segment ~ '^[A-Za-z0-9_~.%+=-]+$' and p_segment ~ '[0-9]' and p_segment ~ '[A-Za-z]'
        and length(p_segment) - length(replace(p_segment, '-', '')) <= 1)
    -- Random case: a case change at one in three characters or more (CamelCase words change far less often).
    or (length(p_segment) >= 20 and p_segment ~ '^[A-Za-z0-9_~.%+=-]+$'
        and regexp_count(p_segment, '[a-z](?=[A-Z])|[A-Z](?=[a-z])') * 3 >= length(p_segment))
    -- Grouped keys: three or more groups of 3-12 letters and digits, at least three of them mixing both.
    or (p_segment ~ '^[A-Za-z0-9]{3,12}(-[A-Za-z0-9]{3,12}){2,}$'
        and (select count(*) from unnest(string_to_array(p_segment, '-')) as part
             where part ~ '[0-9]' and part ~ '[A-Za-z]') >= 3) then
    return '***';
  end if;
  return p_segment;
end;
$$;

-- Masks every URL and relative reference inside free text (descriptions, recommendations, evidence strings and
-- keys) in one pass: the text is split into runs of URL characters and separators, and each run that contains a
-- reference keeps its leading text (href=, a parenthesis, a word) and has the reference from its first "scheme://",
-- "//", "/" or "?" masked by mask_url. Ordinary slashes and question marks pass through mask_url unchanged.
create or replace function audit_internal.mask_text(p_value text)
returns text
language plpgsql
immutable
parallel safe
set search_path = ''
as $$
declare
  result text;
begin
  if p_value is null then
    return null;
  end if;
  -- Without "/" or "?" there is no reference to mask (most evidence strings): skip the split.
  if strpos(p_value, '/') = 0 and strpos(p_value, '?') = 0 then
    return case when length(p_value) > 2048 then left(p_value, 2047) || '…' else p_value end;
  end if;
  select coalesce(string_agg(case
      when piece.start = 0 then piece.text
      else left(piece.text, piece.start - 1) || audit_internal.mask_url(substr(piece.text, piece.start)) end, '' order by piece.n), '')
  into result
  from (
    select chunk.n, chunk.match[1] as text,
      case
        when strpos(chunk.match[1], '/') = 0 and strpos(chunk.match[1], '?') = 0 then 0
        when regexp_instr(chunk.match[1], '([A-Za-z][A-Za-z0-9+.-]*:)?//') > 0
          then regexp_instr(chunk.match[1], '([A-Za-z][A-Za-z0-9+.-]*:)?//')
        else regexp_instr(chunk.match[1], '[/?]')
      end as start
    from regexp_matches(left(p_value, 8192), '[^\s"''<>]+|[\s"''<>]+', 'g') with ordinality as chunk(match, n)
  ) as piece;
  return case when length(result) > 2048 then left(result, 2047) || '…' else result end;
end;
$$;

-- Recompute the stored display columns with the corrected functions (same expressions; one rewrite per table).
alter table public.analysis_pages
  alter column url_display set expression as (audit_internal.mask_url(url)),
  alter column final_url_display set expression as (audit_internal.mask_url(final_url)),
  alter column canonical_url_display set expression as (audit_internal.mask_url(canonical_url)),
  alter column redirect_chain_display set expression as (audit_internal.mask_jsonb(redirect_chain, 0));
alter table public.analysis_findings
  alter column description_display set expression as (audit_internal.mask_text(description)),
  alter column recommendation_display set expression as (audit_internal.mask_text(recommendation)),
  alter column evidence_display set expression as (audit_internal.mask_jsonb(evidence, 0));
alter table public.analysis_url_checks
  alter column url_display set expression as (audit_internal.mask_url(url)),
  alter column final_url_display set expression as (audit_internal.mask_url(final_url));

-- Availability evidence (attributes unchanged: still a single inlinable expression).
create or replace function audit_internal.status_evidence(p_page audit_internal.page_facts, p_class text, p_attribution text)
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
    -- 1xx, an unresolved 3xx or 304 from either source: neither restored nor a different failure.
    when p_page.http_status not between 200 and 299 or p_page.own_http_status not between 200 and 299 then 'status_inconclusive'
    when p_attribution = 'website' then 'ok:availability_restored_confirmed'
    else 'ok:availability_restored'
  end;
$$;

create or replace function audit_internal.fetch_evidence(p_page audit_internal.page_facts, p_attribution text)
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
    when p_page.http_status not between 200 and 299 or p_page.own_http_status not between 200 and 299 then 'status_inconclusive'
    else 'ok:page_fetched'
  end;
$$;

-- The run's link coverage is complete: not partial, no in-scope URL left at the depth limit, and every page of the
-- run fetched and either 2xx with its links collected or gone (404 / 410). Computed once per comparison.
create or replace function audit_internal.link_coverage_complete(p_run public.analysis_runs)
returns boolean
language sql
stable
set search_path = ''
as $$
  select p_run.partial is false
    and not exists (select 1 from public.analysis_crawl_urls as crawl
                    where crawl.run_id = p_run.id and crawl.skip_reason = 'depth')
    and not exists (select 1 from public.analysis_pages as page
                    where page.run_id = p_run.id
                      and not coalesce(page.fetch_status = 'fetched' and (
                        (page.http_status between 200 and 299 and (page.signal_status ->> 'links') = 'collected')
                        or page.http_status in (404, 410)), false));
$$;
