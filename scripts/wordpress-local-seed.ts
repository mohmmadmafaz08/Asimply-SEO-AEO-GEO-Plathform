// Local WordPress validation workspace (docs/testing/wordpress-local.md). Creates, or replaces, ONE organization with a
// fixed id and two projects for the local test sites (tests/wordpress): http://yoast.wp.test/ and
// http://rankmath.wp.test/. It reads the live pages of those sites, applies the product's own HTML parser and page
// rules, and stores the result as one completed analysis run per project, so Website Audit findings exist to create
// tasks from. Firecrawl is not used, the projects are marked verified (a *.wp.test name cannot be DNS-verified), and
// nothing outside this organization is read or written. Local stack only.
//
//   npx tsx scripts/wordpress-local-seed.ts --member <clerk user id>:<owner|admin|editor|viewer> [--member ...]
//   npx tsx scripts/wordpress-local-seed.ts --remove
import { spawnSync } from 'node:child_process';
import { request } from 'node:http';
import { localStack } from './dev-stack.mjs';
import { evaluatePage } from '../supabase/functions/_shared/analysis/rules.ts';
import { parseDocument } from '../supabase/functions/_shared/crawl/html/document.ts';
import { extractHead } from '../supabase/functions/_shared/crawl/html/head.ts';
import { extractHeadings } from '../supabase/functions/_shared/crawl/html/headings.ts';

export const VALIDATION_ORG = '6d700000-0000-4000-8000-000000000001';
const SITES = [
  { key: 'yoast', project: '6d700000-0000-4000-8000-0000000000a1', run: '6d700000-0000-4000-8000-0000000000b1', name: 'WordPress test (Yoast SEO)', port: 8081 },
  { key: 'rankmath', project: '6d700000-0000-4000-8000-0000000000a2', run: '6d700000-0000-4000-8000-0000000000b2', name: 'WordPress test (Rank Math)', port: 8082 },
] as const;
const PATHS = ['/services/', '/about-us/', '/contact/'];
const ROLES = new Set(['owner', 'admin', 'editor', 'viewer']);

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

/** GET through the published 127.0.0.1 port, with the site's own host name (as the Edge Functions see it). */
function fetchPage(port: number, host: string, path: string): Promise<{ status: number; html: string }> {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path, headers: { host }, timeout: 15_000 }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, html: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    req.end();
  });
}

async function observe(site: (typeof SITES)[number]) {
  const host = `${site.key}.wp.test`;
  const pages = [];
  for (const path of PATHS) {
    const url = `http://${host}${path}`;
    const { status, html } = await fetchPage(site.port, host, path);
    if (status !== 200) fail(`${url} answered HTTP ${status}. Start and provision the test sites first (docs/testing/wordpress-local.md).`);
    const document = parseDocument(html, url);
    if ('error' in document) fail(`${url} could not be parsed (${document.error}).`);
    const head = extractHead(document);
    const headings = extractHeadings(document).headings.slice(0, 100).map((h) => ({ level: h.level, text: h.text.slice(0, 300) }));
    const snapshot = { final_url: url, http_status: status, title: head.title, meta_description: head.metaDescription, headings,
      internal_link_count: 0, external_link_count: 0, word_count: html.replace(/<[^>]+>/g, ' ').split(/\s+/).filter(Boolean).length };
    const findings = evaluatePage(snapshot).filter((finding) => finding.category === 'metadata');
    pages.push({ url, snapshot, findings });
  }
  return pages;
}

function psql(dbContainer: string, sql: string) {
  const result = spawnSync('docker', ['exec', '-i', dbContainer, 'psql', '-U', 'postgres', '-d', 'postgres', '-X', '-q', '-v', 'ON_ERROR_STOP=1', '-At'],
    { input: sql, encoding: 'utf8' });
  if (result.status !== 0) fail(`psql failed: ${result.stderr.trim()}`);
  return result.stdout.trim();
}

const quote = (value: string) => `'${value.replace(/'/g, "''")}'`;

async function main() {
  const { dbContainer, apiUrl } = localStack();
  if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(apiUrl)) fail('Refusing: this tool runs only against the local Supabase stack.');
  const remove = process.argv.includes('--remove');
  const members = process.argv.flatMap((arg, i) => (process.argv[i - 1] === '--member' ? [arg] : [])).map((value) => {
    const [user, role] = value.split(':');
    if (!/^user_[A-Za-z0-9]{10,64}$/.test(user ?? '') || !ROLES.has(role ?? '')) fail(`Invalid --member ${value} (expected user_…:role).`);
    return { user, role };
  });
  if (!remove && !members.some((m) => m.role === 'owner')) fail('Give at least one --member <clerk user id>:owner.');

  // Deleting the organization removes its projects, runs, connections, tasks and history (ON DELETE CASCADE). It is
  // refused if the organization holds a Google connection: that would mean it was used for something else.
  const guard = `do $$ begin
    if exists (select 1 from public.gsc_connections c join public.projects p on p.id = c.project_id where p.organization_id = ${quote(VALIDATION_ORG)})
    then raise exception 'The validation organization has a Google connection; refusing to replace it.'; end if; end $$;
    delete from public.organizations where id = ${quote(VALIDATION_ORG)};`;
  if (remove) {
    psql(dbContainer, `begin; ${guard} commit;`);
    console.log('Removed the WordPress validation organization.');
    return;
  }

  const owner = members.find((m) => m.role === 'owner')!.user;
  const statements = [`insert into public.organizations (id, name, company_type, created_by) values (${quote(VALIDATION_ORG)}, 'WordPress validation (local)', 'Agency', ${quote(owner)});`,
    ...members.map((m) => `insert into public.organization_members (organization_id, user_id, role) values (${quote(VALIDATION_ORG)}, ${quote(m.user)}, ${quote(m.role)});`)];
  let total = 0;
  for (const site of SITES) {
    const pages = await observe(site);
    const findings = pages.reduce((sum, page) => sum + page.findings.length, 0);
    total += findings;
    statements.push(`insert into public.projects (id, organization_id, name, domain, normalized_url, verification_status, verification_method, verified_at)
      values (${quote(site.project)}, ${quote(VALIDATION_ORG)}, ${quote(site.name)}, ${quote(`${site.key}.wp.test`)}, ${quote(`http://${site.key}.wp.test/`)}, 'verified', 'html_meta', now());`,
    `insert into public.business_contexts (project_id, industry, target_locations, products_services, target_audience, competitor_urls)
      values (${quote(site.project)}, 'Web design studio (local WordPress test site)', array['Local'], array['Website design', 'Website maintenance'],
      'Small businesses', array[]::text[]);`,
    `insert into public.analysis_runs (id, project_id, organization_id, scope, page_limit, status, stage, pages_done, pages_total, findings_count, requested_by,
      started_at, finished_at, engine_version) values (${quote(site.run)}, ${quote(site.project)}, ${quote(VALIDATION_ORG)}, 'site', 10, 'succeeded', 'completed',
      ${pages.length}, ${pages.length}, ${findings}, ${quote(owner)}, now() - interval '1 minute', now(), 'v2');`);
    pages.forEach((page, index) => {
      const pageId = `6d700000-0000-4000-8000-0000000${site.key === 'yoast' ? 'c' : 'd'}000${index}`;
      const s = page.snapshot;
      statements.push(`insert into public.analysis_pages (id, run_id, project_id, organization_id, url, final_url, normalized_url, http_status, title,
        meta_description, headings, internal_link_count, external_link_count, word_count, fetched_at, depth, source, fetch_status, indexability)
        values (${quote(pageId)}, ${quote(site.run)}, ${quote(site.project)}, ${quote(VALIDATION_ORG)}, ${quote(page.url)}, ${quote(page.url)}, ${quote(page.url)},
        ${s.http_status}, ${s.title === null ? 'null' : quote(s.title)}, ${s.meta_description === null ? 'null' : quote(s.meta_description)},
        ${quote(JSON.stringify(s.headings))}::jsonb, 0, 0, ${s.word_count}, now(), 1, 'link', 'fetched', 'indexable');`);
      for (const f of page.findings) {
        statements.push(`insert into public.analysis_findings (run_id, page_id, project_id, organization_id, rule_id, rule_version, category, severity, title,
          description, recommendation, evidence, scope, origin, attribution) values (${quote(site.run)}, ${quote(pageId)}, ${quote(site.project)},
          ${quote(VALIDATION_ORG)}, ${quote(f.rule_id)}, ${f.rule_version}, ${quote(f.category)}, ${quote(f.severity)}, ${quote(f.title)}, ${quote(f.description)},
          ${quote(f.recommendation)}, ${quote(JSON.stringify(f.evidence))}::jsonb, 'page', 'page_rule', 'website');`);
      }
    });
  }
  psql(dbContainer, `begin; ${guard}\n${statements.join('\n')}\ncommit;`);
  console.log(JSON.stringify({ organization: VALIDATION_ORG, projects: Object.fromEntries(SITES.map((s) => [s.key, s.project])), metadata_findings: total }));
}

await main();
