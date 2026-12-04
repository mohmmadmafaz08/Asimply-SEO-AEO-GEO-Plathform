-- M4.6.1 (part 1): masked display columns and derived match keys, computed at write time.
--
-- Browser roles will read only these columns (part 3 revokes table-level SELECT and grants column allowlists);
-- the original URLs stay in place for the crawler, matching and fingerprints and are read only by service_role.
--
-- Masking (display only, never used for matching):
--   * credentials (user:password@) and fragments (#...) are removed;
--   * EVERY query value is replaced by ***, whatever the parameter name; valueless parameters and names that are
--     not plain (encoded, unusual characters, longer than 40) are replaced by *** entirely;
--   * path segments that look like secrets are replaced by ***: e-mail addresses, JWT-shaped values, hex of 32+
--     characters, UUIDs, digit runs of 12+, token-like runs (20+ characters of letters and digits with at most
--     one hyphen), and matrix parameters (;jsessionid=...);
--   * every URL inside free text and JSON (strings and object keys) is masked the same way; JSON deeper than
--     8 levels becomes "[omitted]"; display strings are capped at 2,048 characters.
-- The path rules are heuristics: a secret in an ordinary-looking path segment, or in page text, is not detected.

-- Hash of a URL as the crawler computes it (sha256 of the UTF-8 text). convert_to is STABLE only because of
-- encoding lookups; with a fixed target encoding the result never changes.
create function audit_internal.url_hash_of(p_value text)
returns bytea
language sql
immutable
parallel safe
set search_path = ''
as $$
  select case when p_value is null then null else sha256(convert_to(p_value, 'UTF8')) end;
$$;

create function audit_internal.mask_segment(p_segment text)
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
    or p_segment ~ '^[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}$'
    or p_segment ~* '^[0-9a-f]{32,}$'
    or p_segment ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    or p_segment ~ '[0-9]{12,}'
    or (length(p_segment) >= 20 and p_segment ~ '^[A-Za-z0-9_~.%+=-]+$' and p_segment ~ '[0-9]' and p_segment ~ '[A-Za-z]'
        and length(p_segment) - length(replace(p_segment, '-', '')) <= 1) then
    return '***';
  end if;
  return p_segment;
end;
$$;

create function audit_internal.mask_url(p_value text)
returns text
language plpgsql
immutable
parallel safe
set search_path = ''
as $$
declare
  rest text := left(p_value, 4096);
  prefix text := '';
  authority text;
  path text;
  query text;
  part text;
  name text;
  masked text[] := '{}';
  result text;
begin
  if p_value is null then
    return null;
  end if;
  if rest ~ '^([A-Za-z][A-Za-z0-9+.-]*:)?//' then
    prefix := substring(rest from '^((?:[A-Za-z][A-Za-z0-9+.-]*:)?//)');
    rest := substr(rest, length(prefix) + 1);
    authority := substring(rest from '^([^/?#]*)');
    rest := substr(rest, length(authority) + 1);
    prefix := lower(prefix) || regexp_replace(authority, '^.*@', '');
  end if;
  rest := split_part(rest, '#', 1);
  path := split_part(rest, '?', 1);
  if position('?' in rest) > 0 then
    query := substr(rest, position('?' in rest) + 1);
  end if;
  path := array_to_string(array(
    select audit_internal.mask_segment(segment) from unnest(string_to_array(path, '/')) with ordinality as s(segment, n) order by n), '/');
  if query is not null then
    for part in select unnest(regexp_split_to_array(query, '[&;]')) loop
      if part = '' then
        masked := masked || ''::text;
      elsif position('=' in part) = 0 then
        masked := masked || '***'::text;
      else
        name := split_part(part, '=', 1);
        masked := masked || ((case when name ~ '^[A-Za-z0-9_.\[\]-]{1,40}$' then name else '***' end) || '=***');
      end if;
    end loop;
    query := '?' || array_to_string(masked, '&');
  end if;
  result := prefix || path || coalesce(query, '');
  return case when length(result) > 2048 then left(result, 2047) || '…' else result end;
end;
$$;

-- Masks every URL inside free text (descriptions, recommendations, evidence strings and keys).
create function audit_internal.mask_text(p_value text)
returns text
language plpgsql
immutable
parallel safe
set search_path = ''
as $$
declare
  result text := left(p_value, 8192);
  found text;
begin
  if p_value is null then
    return null;
  end if;
  for found in
    select distinct match[1] from regexp_matches(result, '((?:[A-Za-z][A-Za-z0-9+.-]*:)?//[^\s"''<>]+)', 'g') as match
    order by 1 desc
  loop
    result := replace(result, found, audit_internal.mask_url(found));
  end loop;
  return case when length(result) > 2048 then left(result, 2047) || '…' else result end;
end;
$$;

create function audit_internal.mask_jsonb(p_value jsonb, p_depth integer default 0)
returns jsonb
language plpgsql
immutable
parallel safe
set search_path = ''
as $$
declare
  text_value text;
begin
  if p_value is null then
    return null;
  end if;
  if p_depth > 8 then
    return to_jsonb('[omitted]'::text);
  end if;
  case jsonb_typeof(p_value)
    when 'string' then
      text_value := p_value #>> '{}';
      return to_jsonb(case when text_value ~ '^([A-Za-z][A-Za-z0-9+.-]*:)?//' or text_value ~ '^[/?]'
        then audit_internal.mask_url(text_value) else audit_internal.mask_text(text_value) end);
    when 'array' then
      return coalesce((select jsonb_agg(audit_internal.mask_jsonb(element, p_depth + 1) order by position)
                       from jsonb_array_elements(p_value) with ordinality as item(element, position)), '[]'::jsonb);
    when 'object' then
      return coalesce((select jsonb_object_agg(audit_internal.mask_text(key), audit_internal.mask_jsonb(value, p_depth + 1))
                       from jsonb_each(p_value)), '{}'::jsonb);
    else
      return p_value;
  end case;
end;
$$;

-- Our own request's HTTP status (head_source), when it was collected.
create function audit_internal.own_status(p_head_source jsonb)
returns integer
language sql
immutable
parallel safe
set search_path = ''
as $$
  select case when p_head_source ->> 'status' = 'collected' and jsonb_typeof(p_head_source -> 'http_status') = 'number'
    then (p_head_source ->> 'http_status')::integer end;
$$;

-- Hashes of the declared hreflang targets (as written), for comparisons.
create function audit_internal.hreflang_hashes(p_hreflang jsonb)
returns bytea[]
language sql
immutable
parallel safe
set search_path = ''
as $$
  select case when jsonb_typeof(p_hreflang) = 'array' then array(
    select audit_internal.url_hash_of(alternate ->> 'href') from jsonb_array_elements(p_hreflang) as alternate
    where alternate ->> 'href' is not null) end;
$$;

revoke all on function audit_internal.url_hash_of(text), audit_internal.mask_segment(text), audit_internal.mask_url(text),
  audit_internal.mask_text(text), audit_internal.mask_jsonb(jsonb, integer), audit_internal.own_status(jsonb),
  audit_internal.hreflang_hashes(jsonb) from public, anon, authenticated;
grant execute on function audit_internal.url_hash_of(text), audit_internal.mask_segment(text), audit_internal.mask_url(text),
  audit_internal.mask_text(text), audit_internal.mask_jsonb(jsonb, integer), audit_internal.own_status(jsonb),
  audit_internal.hreflang_hashes(jsonb) to service_role;

-- Generated columns (one table rewrite each).
alter table public.analysis_pages
  add column url_display text generated always as (audit_internal.mask_url(url)) stored,
  add column final_url_display text generated always as (audit_internal.mask_url(final_url)) stored,
  add column canonical_url_display text generated always as (audit_internal.mask_url(canonical_url)) stored,
  add column redirect_chain_display jsonb generated always as (audit_internal.mask_jsonb(redirect_chain, 0)) stored,
  -- The page's URL key across runs: the normalized URL, or the URL of a homepage (M2) page that has none.
  add column url_key_hash bytea generated always as (audit_internal.url_hash_of(coalesce(normalized_url, url))) stored,
  add column canonical_hash bytea generated always as (audit_internal.url_hash_of(canonical_url)) stored,
  add column hreflang_hashes bytea[] generated always as (audit_internal.hreflang_hashes(hreflang)) stored,
  add column own_http_status integer generated always as (audit_internal.own_status(head_source)) stored;

alter table public.analysis_findings
  add column description_display text generated always as (audit_internal.mask_text(description)) stored,
  add column recommendation_display text generated always as (audit_internal.mask_text(recommendation)) stored,
  add column evidence_display jsonb generated always as (audit_internal.mask_jsonb(evidence, 0)) stored;

alter table public.analysis_url_checks
  add column url_display text generated always as (audit_internal.mask_url(url)) stored,
  add column final_url_display text generated always as (audit_internal.mask_url(final_url)) stored,
  add column observation_count integer generated always as (
    case when jsonb_typeof(observations) = 'array' then jsonb_array_length(observations) else 0 end) stored;
