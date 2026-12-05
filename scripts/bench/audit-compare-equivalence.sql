-- M4.8a: full result-set equivalence of audit_compare before and after a change (LOCAL stack only).
--
-- 1. On the old schema, seed scripts/bench/audit-seed.sql and keep the old function as bench_v1.audit_compare
--    (pg_get_functiondef with the name changed and audit_internal.page_limit(p_limit) replaced by
--    coalesce(p_limit, 25), so one call returns every row).
-- 2. Apply the new migration (supabase migration up), then run this file:
--      Get-Content scripts/bench/audit-compare-equivalence.sql -Raw | docker exec -i <db> psql -U supabase_admin -d postgres
-- 3. supabase db reset afterwards.
--
-- Every compatible and incompatible pair of the bench project (site and homepage runs) is compared under several
-- filter sets, on the seed as is and with derived cases (superseded failures, changed rule versions, a partial run,
-- a run without manifest), inside a transaction that is rolled back. The new fields are removed from the new result;
-- everything else, including the order of every row, must be identical. It also checks that matched_by_class and
-- matched_by_source equal the totals of the corresponding filtered calls.

\set ON_ERROR_STOP on
begin;
create schema bench_v2;
grant usage on schema bench_v2 to authenticated;
do $do$
declare def text := pg_get_functiondef('public.audit_compare(uuid,uuid,uuid,jsonb,text,integer,text)'::regprocedure);
begin
  def := replace(replace(def, 'FUNCTION public.audit_compare(', 'FUNCTION bench_v2.audit_compare('),
    'audit_internal.page_limit(p_limit)', 'coalesce(p_limit, 25)');
  execute def;
end $do$;
grant execute on all functions in schema bench_v2 to authenticated;

create function pg_temp.strip(r jsonb) returns jsonb language sql immutable as $$
  select case when r ->> 'status' <> 'ok' then r else (r - 'sort') || jsonb_build_object(
    'runs', jsonb_build_object('base', (r -> 'runs' -> 'base') - 'scope' - 'engine_version',
                               'compared', (r -> 'runs' -> 'compared') - 'scope' - 'engine_version'),
    'counts', (r -> 'counts') - 'matched_by_class' - 'matched_by_source',
    'items', (select coalesce(jsonb_agg((i - 'base_page_id' - 'page_id' - 'other_page_id' - 'base_evidence_level' - 'evidence_level') order by n), '[]')
              from jsonb_array_elements(r -> 'items') with ordinality as x(i, n))) end;
$$;
create temp table eq (label text, pair text, filters jsonb, rows integer, same boolean, counts_ok boolean);
grant all on eq to authenticated;
grant execute on all functions in schema pg_temp to authenticated;

select p.id as project from projects p where p.name = 'Bench site 1' \gset

create function pg_temp.check_all(p_label text, p_project uuid) returns void language plpgsql as $$
declare
  pair record;
  f jsonb;
  v1 jsonb;
  v2 jsonb;
  c text;
  ok boolean;
begin
  for pair in
    select a.id as base, b.id as run, a.scope || ':' || a.pages_total || '->' || b.pages_total as label
    from public.analysis_runs a join public.analysis_runs b on b.project_id = a.project_id and a.id <> b.id
    where a.project_id = p_project
      and ((a.scope = 'site' and b.scope = 'site')
        or (a.id in (select id from public.analysis_runs where project_id = p_project and scope = 'homepage' order by id limit 3)
            and b.id in (select id from public.analysis_runs where project_id = p_project and scope = 'homepage' order by id limit 3))
        or (a.scope = 'homepage' and b.scope = 'site' and b.pages_total = 10 and a.id = (select min(id::text)::uuid from public.analysis_runs
            where project_id = p_project and scope = 'homepage')))
  loop
    foreach f in array array['{}', '{"class":["new"]}', '{"class":["not_comparable_new"]}', '{"class":["persistent"]}',
      '{"class":["rule_changed"]}', '{"class":["resolved"]}', '{"class":["superseded"]}', '{"class":["not_reassessed"]}',
      '{"severity":["high","medium"]}', '{"category":["metadata","links","availability"]}',
      '{"class":["persistent","resolved","superseded"],"severity":["high","low"],"category":["metadata","availability"]}']::jsonb[] loop
      v1 := bench_v1.audit_compare(p_project, pair.base, pair.run, f, null, 100000);
      v2 := bench_v2.audit_compare(p_project, pair.base, pair.run, f, null, 100000);
      ok := true;
      if v2 ->> 'status' = 'ok' and not (f ? 'class') then
        -- Per-class counts under the other filters equal the class-filtered totals.
        for c in select unnest(array['new', 'not_comparable_new', 'persistent', 'rule_changed', 'resolved', 'superseded', 'not_reassessed']) loop
          ok := ok and coalesce((v2 -> 'counts' -> 'matched_by_class' ->> c)::integer, 0)
            = (public.audit_compare(p_project, pair.base, pair.run, f || jsonb_build_object('class', jsonb_build_array(c)), null, 1) ->> 'total')::integer;
        end loop;
        ok := ok and (v2 -> 'counts' -> 'matched_by_source' ->> 'website')::integer
          = (public.audit_compare(p_project, pair.base, pair.run, f || '{"source":"website"}', null, 1) ->> 'total')::integer;
        ok := ok and (v2 -> 'counts' -> 'matched_by_source' ->> 'limitations')::integer
          = (public.audit_compare(p_project, pair.base, pair.run, f || '{"source":"limitations"}', null, 1) ->> 'total')::integer;
      end if;
      insert into eq values (p_label, pair.label, f, jsonb_array_length(coalesce(v1 -> 'items', '[]')), v1 = pg_temp.strip(v2), ok);
    end loop;
  end loop;
end $$;
grant execute on all functions in schema pg_temp to authenticated;

-- 1. The seed as is.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"bench_user_1","role":"authenticated"}', true);
select pg_temp.check_all('seed', :'project');
reset role;

-- 2. Derived cases (rolled back with the transaction).
select r.id as old300 from analysis_runs r where r.project_id = :'project' and r.pages_total = 300
  order by r.created_at, r.id limit 1 \gset
select r.id as new300 from analysis_runs r where r.project_id = :'project' and r.pages_total = 300
  order by r.created_at desc, r.id desc limit 1 \gset
-- Superseded: 60 base-only page findings become website 404s whose page now answers 500 (own request too).
with picked as (
  select f.id, f.page_id from analysis_findings f
  where f.run_id = :'old300' and f.page_id is not null and f.scope = 'page'
    and not exists (select 1 from analysis_findings c where c.run_id = :'new300' and c.fingerprint = f.fingerprint)
  order by f.id limit 60)
update analysis_findings f set rule_id = 'availability.not_found', attribution = 'website',
  rule_version = coalesce(((select rule_manifest from analysis_runs where id = :'new300') -> 'rules' ->> 'availability.not_found')::integer, 1)
from picked where f.id = picked.id;
-- own_http_status is generated from head_source.
update analysis_pages p set http_status = 500, head_source = jsonb_build_object('status', 'collected', 'http_status', 500)
where p.run_id = :'new300' and p.url_key_hash in (select pg.url_key_hash from analysis_findings f join analysis_pages pg on pg.id = f.page_id
  where f.run_id = :'old300' and f.rule_id = 'availability.not_found');
-- Rule changed: 80 matched findings of the newer run have a new rule version.
update analysis_findings f set rule_version = f.rule_version + 1
where f.id in (select c.id from analysis_findings c where c.run_id = :'new300'
  and exists (select 1 from analysis_findings b where b.run_id = :'old300' and b.fingerprint = c.fingerprint) order by c.id limit 80);
-- Provider-attributed (limitations) on both sides for some matched findings, and an attribution change for others.
update analysis_findings f set attribution = 'provider'
where f.id in (select c.id from analysis_findings c where c.run_id = :'new300' order by c.id desc limit 40);
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"bench_user_1","role":"authenticated"}', true);
select pg_temp.check_all('derived', :'project');
reset role;
select (select jsonb_object_agg(class, n) from (select i ->> 'class' as class, count(*) n
  from jsonb_array_elements(bench_v2.audit_compare(:'project', :'old300', :'new300', '{}', null, 100000) -> 'items') i group by 1) s) as derived_classes;
update analysis_runs set partial = true where id = :'new300';
update analysis_runs set rule_manifest = null where id = :'old300';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"bench_user_1","role":"authenticated"}', true);
select pg_temp.check_all('partial, no manifest', :'project');
reset role;

\pset footer off
select label, count(*) as calls, sum(rows) as rows_compared, count(*) filter (where not same) as different,
  count(*) filter (where not counts_ok) as count_mismatches from eq group by label order by label;
select label, pair, filters from eq where not same or not counts_ok limit 10;
rollback;
