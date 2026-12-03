-- M4.6: measure candidate indexes for the audit RPCs. LOCAL DATABASE ONLY, after audit-seed.sql.
-- For each candidate: median in-database time of the queries it targets (15 calls each, as bench_user_1
-- under row-level security), without and with the index. Every candidate is dropped again at the end.
\set ON_ERROR_STOP on
select p.id as project, (select id from public.analysis_runs r where r.project_id = p.id and r.scope = 'site' and r.pages_total = 300
  order by created_at desc limit 1) as run
from public.projects p where p.name = 'Bench site 1' \gset
select id as page from public.analysis_pages where run_id = :'run' and fetch_status = 'fetched' order by url limit 1 offset 5 \gset

create function pg_temp.median_ms(p_sql text) returns numeric language plpgsql as $$
declare
  started timestamptz;
  samples numeric[] := '{}';
begin
  execute 'set role authenticated';
  perform set_config('request.jwt.claims', '{"sub":"bench_user_1","role":"authenticated"}', true);
  for i in 1..17 loop
    started := clock_timestamp();
    execute p_sql;
    if i > 2 then
      samples := samples || (extract(epoch from clock_timestamp() - started) * 1000)::numeric;
    end if;
  end loop;
  execute 'reset role';
  return round((select percentile_cont(0.5) within group (order by sample) from unnest(samples) as sample)::numeric, 1);
end;
$$;

create temp table queries (label text, sql text);
insert into queries values
  ('search title "bench finding metadata"', format($q$select public.audit_findings(%L, %L, '{"q":"bench finding metadata"}')$q$, :'project', :'run')),
  ('search URL "/p/12"', format($q$select public.audit_findings(%L, %L, '{"q":"/p/12"}')$q$, :'project', :'run')),
  ('findings title sort, 100', format($q$select public.audit_findings(%L, %L, '{}', 'title', null, 100)$q$, :'project', :'run')),
  ('findings severity sort, 25', format($q$select public.audit_findings(%L, %L, '{}', 'severity', null, 25)$q$, :'project', :'run')),
  ('findings of one page', format($q$select public.audit_findings(%L, %L, jsonb_build_object('page_id', %L))$q$, :'project', :'run', :'page')),
  ('pages, findings sort', format($q$select public.audit_pages(%L, %L, '{}', 'findings', null, 100)$q$, :'project', :'run')),
  ('facets', format($q$select public.audit_finding_facets(%L, %L)$q$, :'project', :'run')),
  ('link targets, outcome filter', format($q$select public.audit_link_targets(%L, %L, '{"outcome":["confirmed_broken"]}')$q$, :'project', :'run'));

create temp table candidates (label text, ddl text, drop_ddl text, targets text[]);
insert into candidates values
  ('pg_trgm GIN on analysis_findings.title', 'create index bench_trgm on public.analysis_findings using gin (title extensions.gin_trgm_ops)',
   'drop index public.bench_trgm', array['search title "bench finding metadata"', 'search URL "/p/12"']),
  ('btree analysis_findings (run_id, title, severity_rank, id)', 'create index bench_title on public.analysis_findings (run_id, title, severity_rank, id)',
   'drop index public.bench_title', array['findings title sort, 100']),
  ('btree analysis_findings (run_id, attribution, severity_rank, id)', 'create index bench_attr on public.analysis_findings (run_id, attribution, severity_rank, id)',
   'drop index public.bench_attr', array['facets', 'findings severity sort, 25']),
  ('btree analysis_findings (run_id, page_id, attribution)', 'create index bench_page_attr on public.analysis_findings (run_id, page_id, attribution)',
   'drop index public.bench_page_attr', array['findings of one page', 'pages, findings sort']),
  ('btree analysis_url_checks (run_id, outcome, id)', 'create index bench_outcome on public.analysis_url_checks (run_id, outcome, id)',
   'drop index public.bench_outcome', array['link targets, outcome filter']);

create extension if not exists pg_trgm with schema extensions;

do $$
declare
  candidate record;
  query record;
  before numeric;
  after numeric;
begin
  for candidate in select * from candidates loop
    for query in select * from queries where label = any (candidate.targets) loop
      before := pg_temp.median_ms(query.sql);
      execute candidate.ddl;
      execute 'analyze public.analysis_findings, public.analysis_url_checks';
      after := pg_temp.median_ms(query.sql);
      execute candidate.drop_ddl;
      raise notice '% | % | without % ms | with % ms', candidate.label, query.label, before, after;
    end loop;
  end loop;
end;
$$;
