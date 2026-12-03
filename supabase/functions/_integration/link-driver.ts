import type { Inngest } from 'npm:inngest@4.27.0';
import type { getServiceSupabase } from '../_shared/supabase.ts';
import { SCENARIOS, type Scenario } from './link-scenarios.ts';

// Drives each scenario as a real site run on the local stack and checks what the database holds.

type Db = ReturnType<typeof getServiceSupabase>;
type Context = {
  db: Db; inngest: Inngest; port: number; project: string; actor: string;
  states: Map<string, { sends: Array<{ key: string; at: number }>; crashed: boolean }>;
};
type CheckRow = {
  url: string; outcome: string | null; error_code: string | null; requests: number; broken_via_redirect: boolean | null;
  observations: Array<{ observed_at: string; outcome: string }>;
};

async function must<T>(query: PromiseLike<{ data: T; error: { message: string } | null }>): Promise<T> {
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return data;
}

async function waitForEnd(ctx: Context, runId: string, scenario: Scenario): Promise<string> {
  let cancelled = false;
  for (let waited = 0; waited < 300; waited += 1) {
    const run = await must(ctx.db.from('analysis_runs').select('status,error_code').eq('id', runId).single()) as
      { status: string; error_code: string | null };
    if (run.status === 'succeeded') return 'succeeded';
    if (run.status === 'failed') return `failed:${run.error_code}`;
    if (scenario.cancelWhileAwaiting && !cancelled) {
      const awaiting = await must(ctx.db.from('analysis_url_checks').select('id').eq('run_id', runId).eq('state', 'awaiting_confirmation'));
      if ((awaiting as unknown[]).length > 0) {
        await must(ctx.db.rpc('cancel_analysis_run', { p_run_id: runId, p_actor_user_id: ctx.actor }));
        cancelled = true;
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  return 'timeout';
}

function evaluate(scenario: Scenario, outcome: string, rows: CheckRow[], state: Context['states'] extends Map<string, infer S> ? S : never): string[] {
  const problems: string[] = [];
  const path = (url: string) => new URL(url).pathname;
  const byPath = new Map(rows.map((row) => [path(row.url), row]));
  if (outcome !== scenario.expect.run) problems.push(`run ${outcome}, expected ${scenario.expect.run}`);
  for (const [target, expected] of Object.entries(scenario.expect.checks)) {
    const row = byPath.get(target);
    const actual = row ? `${row.outcome}:${row.error_code ?? '-'}` : 'missing';
    if (actual !== expected) problems.push(`${target} ${actual}, expected ${expected}`);
  }
  const sends = state.sends.map((send) => send.key);
  if (scenario.expect.sends && sends.join(',') !== scenario.expect.sends.join(',')) problems.push(`requests ${sends.join(',')}`);
  const gaps = state.sends.slice(1).map((send, index) => send.at - state.sends[index].at);
  if (gaps.some((gap) => gap < 1000)) problems.push(`crawl delay violated: gaps ${gaps.join(',')} ms`);
  for (const target of scenario.expect.twoObservationsApart ?? []) {
    const observed = byPath.get(target)?.observations.map((o) => Date.parse(o.observed_at)) ?? [];
    if (observed.length !== 2 || observed[1] - observed[0] < 30_000) problems.push(`${target} observations ${observed.length}, not 30 s apart`);
  }
  for (const target of scenario.expect.viaRedirect ?? []) {
    if (byPath.get(target)?.broken_via_redirect !== true) problems.push(`${target} not marked as broken through a redirect`);
  }
  if (scenario.crash && !state.crashed) problems.push('the injected crash did not happen');
  return problems;
}

type FindingRow = { rule_id: string; analysis_finding_pages: Array<{ page_id: string }> };

/** Site-rule findings of the run: rule id → "count:affected pages". */
async function siteFindings(ctx: Context, runId: string): Promise<Record<string, string>> {
  const rows = await must(ctx.db.from('analysis_findings').select('rule_id,analysis_finding_pages(page_id)')
    .eq('run_id', runId).not('subject', 'is', null)) as FindingRow[];
  const counts: Record<string, [number, number]> = {};
  for (const row of rows) {
    const [count, affected] = counts[row.rule_id] ?? [0, 0];
    counts[row.rule_id] = [count + 1, affected + row.analysis_finding_pages.length];
  }
  return Object.fromEntries(Object.entries(counts).map(([rule, [count, affected]]) => [rule, `${count}:${affected}`]));
}

function compareFindings(expected: Record<string, string> | undefined, actual: Record<string, string>): string[] {
  return Object.entries(expected ?? {}).flatMap(([rule, want]) =>
    (actual[rule] ?? '0:0') === want ? [] : [`${rule} ${actual[rule] ?? '0:0'}, expected ${want}`]);
}

export async function runScenarios(ctx: Context): Promise<number> {
  const registered = await fetch(`http://127.0.0.1:${ctx.port}/api/inngest`, { method: 'PUT' });
  if (!registered.ok) throw new Error(`registration failed: ${registered.status}`);
  const project = await must(ctx.db.from('projects').select('organization_id').eq('id', ctx.project).single()) as { organization_id: string };
  const only = Deno.env.get('LINK_HARNESS_ONLY')?.split(',');
  let failures = 0;
  for (const [name, scenario] of Object.entries(SCENARIOS).filter(([key]) => !only || only.includes(key))) {
    await must(ctx.db.from('organization_usage_limits').upsert({ organization_id: project.organization_id,
      max_pages_per_site_run: scenario.pageLimit ?? 1, max_site_runs_per_day: 50 }, { onConflict: 'organization_id' }));
    const created = await must(ctx.db.rpc('create_analysis_run', { p_project_id: ctx.project, p_actor_user_id: ctx.actor, p_scope: 'site' })) as
      { run_id: string };
    const started = Date.now();
    await ctx.inngest.send({ name: 'harness/link.run', data: { runId: created.run_id, scenario: name } });
    const outcome = await waitForEnd(ctx, created.run_id, scenario);
    const rows = await must(ctx.db.from('analysis_url_checks')
      .select('url,outcome,error_code,requests,broken_via_redirect,observations').eq('run_id', created.run_id).order('id')) as CheckRow[];
    const findings = await siteFindings(ctx, created.run_id);
    const problems = [...evaluate(scenario, outcome, rows, ctx.states.get(created.run_id) ?? { sends: [], crashed: false }),
      ...compareFindings(scenario.expect.findings, findings)];
    failures += problems.length > 0 ? 1 : 0;
    const summary = await must(ctx.db.from('analysis_run_summaries')
      .select('findings_total,duplicate_groups,broken_links,broken_link_source_pages,redirected_links,usage,crawl_limitations')
      .eq('run_id', created.run_id).maybeSingle());
    console.log(JSON.stringify({
      scenario: name, result: problems.length === 0 ? 'PASS' : 'FAIL', problems, run: outcome, site_findings: findings, summary,
      seconds: Math.round((Date.now() - started) / 1000),
      checks: rows.map((row) => ({ path: new URL(row.url).pathname, outcome: row.outcome, code: row.error_code, requests: row.requests,
        via_redirect: row.broken_via_redirect, observations: row.observations.map((o) => `${o.outcome}@${o.observed_at}`) })),
      requests: ctx.states.get(created.run_id)?.sends.map((send) => send.key) ?? [],
    }));
  }
  await must(ctx.db.from('organization_usage_limits').delete().eq('organization_id', project.organization_id));
  return failures;
}
