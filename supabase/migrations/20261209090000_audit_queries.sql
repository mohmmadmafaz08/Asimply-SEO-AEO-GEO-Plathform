-- M4.6 (part 1): rule manifest, audit query helpers and reassessment reference data.
--
-- Read architecture: public audit_* functions run with the CALLER's permissions (security invoker), so
-- the existing row-level security on every analysis table decides what a user can see; no function here
-- bypasses RLS. Internal helpers live in schema audit_internal (not exposed by PostgREST), executable by
-- authenticated only where the read functions need them.
--
-- URL redaction in these responses is display minimization, not an access boundary: organization members
-- may also read their own crawl tables directly (see DEVELOPMENT_STATUS, security decisions).

-- ---------------------------------------------------------------------------
-- Rule manifest: the rule versions a run executes, recorded before any rule runs
-- ---------------------------------------------------------------------------

alter table public.analysis_runs
  add column rule_manifest jsonb check (rule_manifest is null or jsonb_typeof(rule_manifest) = 'object');

create or replace function public.record_rule_manifest(p_run_id uuid, p_manifest jsonb)
returns boolean
language plpgsql
set search_path = ''
as $$
declare
  run_row public.analysis_runs%rowtype;
begin
  if jsonb_typeof(p_manifest) is distinct from 'object' or p_manifest ->> 'engine' is null
    or jsonb_typeof(p_manifest -> 'rules') is distinct from 'object' or length(p_manifest::text) > 16384
    or exists (select 1 from jsonb_each(p_manifest -> 'rules') as rule
               where rule.key !~ '^[a-z0-9_.-]{1,80}$' or jsonb_typeof(rule.value) <> 'number'
                  or (rule.value #>> '{}') !~ '^[1-9][0-9]{0,3}$') then
    raise exception 'Invalid rule manifest' using errcode = '22023';
  end if;
  run_row := app_private.lock_crawling_run(p_run_id, array['discovering']);
  -- Written once: a retried start step sends the same manifest; a different one never replaces it.
  if run_row.rule_manifest is not null then
    return false;
  end if;
  update public.analysis_runs set rule_manifest = p_manifest where id = p_run_id;
  return true;
end;
$$;
revoke all on function public.record_rule_manifest(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.record_rule_manifest(uuid, jsonb) to service_role;

-- ---------------------------------------------------------------------------
-- Internal schema
-- ---------------------------------------------------------------------------

create schema audit_internal;
revoke all on schema audit_internal from public;
grant usage on schema audit_internal to authenticated, service_role;

-- Sensitive query values (same parameter names as crawl/url-redact.ts) and URL credentials.
-- Pure helpers in this schema that run once per row have no SET clause so the planner can inline them (a
-- SET clause blocks inlining and saves/restores settings on every call); they use only pg_catalog built-ins.
create function audit_internal.redact_text(p_value text)
returns text
language sql
immutable
parallel safe
as $$
  select case when p_value is null then null else regexp_replace(
    regexp_replace(p_value, '(https?://)[^/?#\s@]*@', '\1', 'gi'),
    '([?&;])((?:[^=&#\s]*(?:token|secret|passw|pwd|session|sessid|signature|api[_-]?key|auth|credential|otp|nonce|jwt|ticket)[^=&#\s]*)|sid|sig|key|code)=([^&#\s]*)',
    '\1\2=REDACTED', 'gi') end;
$$;

-- Redacts every string inside a JSON value (evidence), object keys included, at most 8 levels deep.
create function audit_internal.redact_jsonb(p_value jsonb, p_depth integer default 0)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_value is null then
    return null;
  end if;
  if p_depth > 8 then
    return to_jsonb('[omitted]'::text);
  end if;
  case jsonb_typeof(p_value)
    when 'string' then return to_jsonb(audit_internal.redact_text(p_value #>> '{}'));
    when 'array' then
      return coalesce((select jsonb_agg(audit_internal.redact_jsonb(element, p_depth + 1) order by position)
                       from jsonb_array_elements(p_value) with ordinality as item(element, position)), '[]'::jsonb);
    when 'object' then
      return coalesce((select jsonb_object_agg(audit_internal.redact_text(key), audit_internal.redact_jsonb(value, p_depth + 1))
                       from jsonb_each(p_value)), '{}'::jsonb);
    else return p_value;
  end case;
end;
$$;

-- ---------------------------------------------------------------------------
-- Parameters, cursors
-- ---------------------------------------------------------------------------

create function audit_internal.fail(p_code text, p_message text)
returns void
language plpgsql
immutable
set search_path = ''
as $$
begin
  raise exception '%: %', p_code, p_message using errcode = '22023';
end;
$$;

create function audit_internal.page_limit(p_limit integer)
returns integer
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_limit is null then
    return 25;
  end if;
  if p_limit < 1 or p_limit > 100 then
    perform audit_internal.fail('INVALID_LIMIT', 'limit must be between 1 and 100');
  end if;
  return p_limit;
end;
$$;

create function audit_internal.filters(p_filters jsonb, p_allowed text[])
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  filters jsonb := coalesce(p_filters, '{}'::jsonb);
begin
  if jsonb_typeof(filters) <> 'object' or length(filters::text) > 4096 then
    perform audit_internal.fail('INVALID_FILTER', 'filters must be an object');
  end if;
  if exists (select 1 from jsonb_object_keys(filters) as key where not (key = any (p_allowed))) then
    perform audit_internal.fail('INVALID_FILTER', 'unknown filter');
  end if;
  return filters;
end;
$$;

-- A list filter: null when absent; otherwise 1-50 distinct allowed strings (or matching p_pattern).
create function audit_internal.text_list(p_filters jsonb, p_key text, p_allowed text[], p_pattern text default null)
returns text[]
language plpgsql
immutable
set search_path = ''
as $$
declare
  value jsonb := p_filters -> p_key;
  items text[];
begin
  if value is null or jsonb_typeof(value) = 'null' then
    return null;
  end if;
  if jsonb_typeof(value) <> 'array' or jsonb_array_length(value) not between 1 and 50
    or exists (select 1 from jsonb_array_elements(value) as element where jsonb_typeof(element) <> 'string') then
    perform audit_internal.fail('INVALID_FILTER', p_key || ' must be a list of 1 to 50 values');
  end if;
  items := array(select distinct element from jsonb_array_elements_text(value) as element order by 1);
  if exists (select 1 from unnest(items) as item
             where (p_allowed is not null and not (item = any (p_allowed)))
                or (p_pattern is not null and item !~ p_pattern)) then
    perform audit_internal.fail('INVALID_FILTER', 'unknown ' || p_key);
  end if;
  return items;
end;
$$;

create function audit_internal.one_of(p_filters jsonb, p_key text, p_allowed text[])
returns text
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_filters -> p_key is null or jsonb_typeof(p_filters -> p_key) = 'null' then
    return null;
  end if;
  if jsonb_typeof(p_filters -> p_key) <> 'string' or not ((p_filters ->> p_key) = any (p_allowed)) then
    perform audit_internal.fail('INVALID_FILTER', 'unknown ' || p_key);
  end if;
  return p_filters ->> p_key;
end;
$$;

create function audit_internal.flag(p_filters jsonb, p_key text)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_filters -> p_key is null or jsonb_typeof(p_filters -> p_key) = 'null' then
    return null;
  end if;
  if jsonb_typeof(p_filters -> p_key) <> 'boolean' then
    perform audit_internal.fail('INVALID_FILTER', p_key || ' must be true or false');
  end if;
  return (p_filters ->> p_key)::boolean;
end;
$$;

create function audit_internal.uuid_param(p_filters jsonb, p_key text)
returns uuid
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_filters -> p_key is null or jsonb_typeof(p_filters -> p_key) = 'null' then
    return null;
  end if;
  if jsonb_typeof(p_filters -> p_key) <> 'string'
    or (p_filters ->> p_key) !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    perform audit_internal.fail('INVALID_FILTER', p_key || ' must be an id');
  end if;
  return (p_filters ->> p_key)::uuid;
end;
$$;

-- Text search: at most 200 characters; LIKE wildcards in the input are matched literally.
create function audit_internal.search_pattern(p_filters jsonb)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  term text;
begin
  if p_filters -> 'q' is null or jsonb_typeof(p_filters -> 'q') = 'null' then
    return null;
  end if;
  if jsonb_typeof(p_filters -> 'q') <> 'string' or length(p_filters ->> 'q') > 200 then
    perform audit_internal.fail('INVALID_FILTER', 'q must be text of at most 200 characters');
  end if;
  term := btrim(p_filters ->> 'q');
  if term = '' then
    return null;
  end if;
  return '%' || replace(replace(replace(term, '\', '\\'), '%', '\%'), '_', '\_') || '%';
end;
$$;

-- A stable form of the filters for cursor binding: lists are already sorted by text_list.
create function audit_internal.binding(p_parts text[])
returns text
language sql
immutable
set search_path = ''
as $$
  select left(encode(sha256(convert_to(array_to_string(p_parts, '|', '~'), 'UTF8')), 'hex'), 32);
$$;

-- Opaque cursor: {v, t: query type, b: binding of the query's inputs, a: id of the last row shown}.
-- It carries no URL or other sensitive value; the row's sort values are read again from the database.
create function audit_internal.cursor_encode(p_type text, p_binding text, p_anchor text)
returns text
language sql
immutable
set search_path = ''
as $$
  select translate(replace(rtrim(encode(convert_to(
    jsonb_build_object('v', 1, 't', p_type, 'b', p_binding, 'a', p_anchor)::text, 'UTF8'), 'base64'), '='), E'\n', ''), '+/', '-_');
$$;

create function audit_internal.cursor_anchor(p_cursor text, p_type text, p_binding text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  padded text;
  body jsonb;
begin
  if p_cursor is null then
    return null;
  end if;
  if length(p_cursor) > 400 or p_cursor !~ '^[A-Za-z0-9_-]+$' then
    perform audit_internal.fail('INVALID_CURSOR', 'malformed cursor');
  end if;
  padded := translate(p_cursor, '-_', '+/');
  padded := padded || repeat('=', (4 - length(padded) % 4) % 4);
  begin
    body := convert_from(decode(padded, 'base64'), 'UTF8')::jsonb;
  exception when others then
    perform audit_internal.fail('INVALID_CURSOR', 'malformed cursor');
  end;
  if jsonb_typeof(body) is distinct from 'object' or body ->> 'v' is distinct from '1' or body ->> 't' is distinct from p_type
    or body ->> 'b' is distinct from p_binding or coalesce(length(body ->> 'a'), 0) not between 1 and 80 then
    perform audit_internal.fail('INVALID_CURSOR', 'the cursor belongs to another query');
  end if;
  return body ->> 'a';
end;
$$;

create function audit_internal.uuid_anchor(p_anchor text)
returns uuid
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_anchor is null then
    return null;
  end if;
  if p_anchor !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    perform audit_internal.fail('INVALID_CURSOR', 'malformed cursor');
  end if;
  return p_anchor::uuid;
end;
$$;

create function audit_internal.status_class(p_fetch_status text, p_http_status integer)
returns text
language sql
immutable
as $$
  select case when p_fetch_status = 'failed' then 'failed' when p_http_status is null then 'unknown'
    else (p_http_status / 100)::text || 'xx' end;
$$;

-- ---------------------------------------------------------------------------
-- Manifests and reassessment reference data
-- ---------------------------------------------------------------------------

-- The homepage engine (M2) as implemented in commit 2259b11 (analysis/rules.ts, unchanged since):
-- twelve rules, all version 1, all evaluated for every saved homepage snapshot.
create function audit_internal.homepage_v1_manifest()
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select '{"engine": "v1", "extractor_version": null, "rules": {"availability.http_error": 1, "metadata.title.missing": 1,
    "metadata.title.long": 1, "metadata.title.short": 1, "metadata.description.missing": 1, "metadata.description.long": 1,
    "metadata.description.short": 1, "headings.h1.missing": 1, "headings.h1.multiple": 1, "headings.level_skipped": 1,
    "links.internal.none": 1, "content.thin": 1}}'::jsonb;
$$;

-- The manifest a run executed: recorded (site runs since M4.6) or the fixed homepage v1 manifest;
-- null when unknown (site runs recorded before M4.6). Never inferred from findings.
create function audit_internal.run_manifest(p_run public.analysis_runs)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select case
    when p_run.rule_manifest is not null then p_run.rule_manifest || '{"source": "recorded"}'::jsonb
    when p_run.scope = 'homepage' and p_run.engine_version = 'v1' then audit_internal.homepage_v1_manifest() || '{"source": "homepage_v1"}'::jsonb
  end;
$$;

-- What it takes for a run to have reassessed a site-run finding (homepage runs: the page was assessed).
--   page_status: the page answered with a known status; page_fetch: the page was fetched;
--   page_signals: fetched, 2xx and every listed signal family collected; page_sitemap: plus a complete
--   sitemap read; group: every affected page reassessed, the rule evaluated without finding-limit
--   omissions and no changed group overlaps; link: conclusive evidence about the same destination
--   (ok_outcomes, or the crawled destination answered 2xx when page_ok) or every referring page
--   reassessed without the link; robots: the destination is no longer blocked, or the links are gone;
--   canonical / hreflang: the declaring page reassessed and the declaration changed or the destination
--   assessed as available; pair: both pages' hreflang lists complete; orphan: the rule evaluated.
create table audit_internal.rule_evidence (
  rule_id text primary key,
  kind text not null check (kind in ('page_status', 'page_fetch', 'page_signals', 'page_sitemap', 'group', 'link', 'robots',
    'canonical', 'hreflang', 'pair', 'orphan')),
  signals text[] not null default '{}',
  extractor_sensitive boolean not null default false,
  ok_outcomes text[] not null default '{}',
  page_ok boolean not null default false
);
revoke all on audit_internal.rule_evidence from public;
grant select on audit_internal.rule_evidence to authenticated, service_role;

insert into audit_internal.rule_evidence (rule_id, kind, signals, extractor_sensitive, ok_outcomes, page_ok) values
  ('availability.not_found', 'page_status', '{}', false, '{}', false),
  ('availability.access_restricted', 'page_status', '{}', false, '{}', false),
  ('availability.rate_limited', 'page_status', '{}', false, '{}', false),
  ('availability.server_error', 'page_status', '{}', false, '{}', false),
  ('availability.http_error', 'page_status', '{}', false, '{}', false),
  ('availability.fetch_failed', 'page_fetch', '{}', false, '{}', false),
  ('availability.redirect_chain', 'page_signals', '{redirects}', false, '{}', false),
  ('availability.redirect_loop', 'page_signals', '{redirects}', false, '{}', false),
  ('metadata.title.missing', 'page_signals', '{rendered_head}', true, '{}', false),
  ('metadata.title.long', 'page_signals', '{rendered_head}', true, '{}', false),
  ('metadata.title.short', 'page_signals', '{rendered_head}', true, '{}', false),
  ('metadata.description.missing', 'page_signals', '{rendered_head}', true, '{}', false),
  ('metadata.description.long', 'page_signals', '{rendered_head}', true, '{}', false),
  ('metadata.description.short', 'page_signals', '{rendered_head}', true, '{}', false),
  ('headings.h1.missing', 'page_signals', '{headings}', true, '{}', false),
  ('headings.h1.multiple', 'page_signals', '{headings}', true, '{}', false),
  ('headings.level_skipped', 'page_signals', '{headings}', true, '{}', false),
  ('canonical.missing', 'page_signals', '{rendered_head,response_headers,source_head}', true, '{}', false),
  ('canonical.multiple', 'page_signals', '{rendered_head,response_headers}', true, '{}', false),
  ('canonical.invalid', 'page_signals', '{rendered_head,response_headers}', true, '{}', false),
  ('canonical.points_elsewhere', 'page_signals', '{rendered_head,response_headers}', true, '{}', false),
  ('structured_data.parse_error', 'page_signals', '{structured_data}', true, '{}', false),
  ('content.thin', 'page_signals', '{content}', true, '{}', false),
  ('indexability.noindex_in_sitemap', 'page_sitemap', '{rendered_head,response_headers}', true, '{}', false),
  ('metadata.title.duplicate', 'group', '{rendered_head}', true, '{}', false),
  ('metadata.description.duplicate', 'group', '{rendered_head}', true, '{}', false),
  ('content.duplicate', 'group', '{content}', true, '{}', false),
  ('content.near_duplicate', 'group', '{content}', true, '{}', false),
  ('links.internal.broken', 'link', '{links}', false, '{reachable,redirected}', true),
  ('links.internal.redirects_to_broken', 'link', '{links}', false, '{reachable,redirected}', true),
  ('links.internal.redirected', 'link', '{links}', false, '{reachable}', false),
  ('links.internal.to_unavailable_page', 'link', '{links}', false, '{reachable,redirected}', true),
  ('indexability.blocked_by_robots_but_linked', 'robots', '{links}', false, '{}', false),
  ('canonical.points_to_non_200', 'canonical', '{rendered_head,response_headers}', false, '{reachable,redirected}', true),
  ('international.hreflang_target_unavailable', 'hreflang', '{rendered_head}', false, '{reachable,redirected}', true),
  ('international.hreflang_missing_return_link', 'pair', '{rendered_head}', false, '{}', false),
  ('international.hreflang_invalid', 'page_signals', '{rendered_head}', false, '{}', false),
  ('links.orphan_in_sitemap', 'orphan', '{}', false, '{}', false);
