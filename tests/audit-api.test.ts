import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  FINDINGS_LIMIT, getRun, getRunFindings, getRunHistory, getRunPages, HISTORY_PAGE_SIZE, PAGES_LIMIT,
} from '../src/lib/api/auditApi.ts';

const PROJECT = '11111111-1111-4111-8111-111111111111';
const RUN = '22222222-2222-4222-8222-222222222222';
const PAGE = '33333333-3333-4333-8333-333333333333';

type Call = { table: string; ops: [string, ...unknown[]][] };

/** A stand-in for the Supabase query builder that records every call. Test-only. */
function fakeClient(response: { data: unknown; error?: { message: string } | null; count?: number | null }) {
  const calls: Call[] = [];
  const client = {
    from(table: string) {
      const call: Call = { table, ops: [] };
      calls.push(call);
      const builder: Record<string, unknown> = {};
      for (const op of ['select', 'eq', 'order', 'limit', 'lt', 'or', 'range']) {
        builder[op] = (...args: unknown[]) => {
          call.ops.push([op, ...args]);
          return builder;
        };
      }
      builder.maybeSingle = () => {
        call.ops.push(['maybeSingle']);
        return Promise.resolve({ data: response.data, error: response.error ?? null });
      };
      builder.then = (resolve: (value: unknown) => void) =>
        resolve({ data: response.data, error: response.error ?? null, count: response.count ?? null });
      return builder;
    },
  };
  return { client: client as unknown as SupabaseClient, calls };
}

const RUN_ROW = {
  id: RUN, scope: 'homepage', page_limit: 1, status: 'succeeded', stage: 'completed', pages_done: 1, findings_count: 1,
  error_code: null, error_message: null, created_at: '2026-11-29T11:43:56Z', started_at: '2026-11-29T11:43:58Z',
  finished_at: '2026-11-29T11:44:05Z',
};

const FINDING_ROW = {
  id: '44444444-4444-4444-8444-444444444444', run_id: RUN, page_id: PAGE, rule_id: 'content.thin', rule_version: 1,
  category: 'content', severity: 'low', title: 'Little text content', description: 'About 90 words.',
  recommendation: 'Explain what you offer.', evidence: { word_count: 90, nested: { not: 'scalar' } },
  created_at: '2026-11-29T11:44:04Z', analysis_pages: { url: 'https://example.test/', final_url: null },
};

function opsOf(call: Call, name: string) {
  return call.ops.filter(([op]) => op === name).map(([, ...args]) => args);
}

test('a run is read only within its project, so a foreign run ID returns nothing', async () => {
  const { client, calls } = fakeClient({ data: null });
  const result = await getRun(PROJECT, RUN, client);

  assert.deepEqual([result.ok, result.data], [true, null]);
  assert.equal(calls[0].table, 'analysis_runs');
  assert.deepEqual(opsOf(calls[0], 'eq'), [['id', RUN], ['project_id', PROJECT]]);
});

test('malformed IDs from the URL never reach the database', async () => {
  const { client, calls } = fakeClient({ data: [] });
  const injected = await getRun(PROJECT, "x' or 1=1", client);
  assert.deepEqual([injected.ok, injected.data], [true, null]);
  assert.equal((await getRunFindings('not-a-uuid', RUN, client)).ok, false);
  assert.equal((await getRunPages(PROJECT, '../..', client)).ok, false);
  assert.equal(calls.length, 0);
});

test('findings load with their page in one bounded, project-scoped request', async () => {
  const { client, calls } = fakeClient({ data: [FINDING_ROW], count: 1 });
  const result = await getRunFindings(PROJECT, RUN, client);

  assert.equal(calls.length, 1, 'no per-finding page requests');
  assert.match(String(opsOf(calls[0], 'select')[0][0]), /analysis_pages!inner\(url,final_url\)/);
  assert.deepEqual(opsOf(calls[0], 'eq'), [['run_id', RUN], ['project_id', PROJECT]]);
  assert.deepEqual(opsOf(calls[0], 'range'), [[0, FINDINGS_LIMIT - 1]]);
  assert.ok(result.ok && result.data);
  assert.equal(result.data.items[0].pageUrl, 'https://example.test/');
  assert.deepEqual(result.data.items[0].evidence, { word_count: 90 }, 'non-scalar evidence is dropped');
  assert.equal(result.data.truncated, false);
});

test('findings report truncation when the run has more than the bound', async () => {
  const { client } = fakeClient({ data: [FINDING_ROW], count: FINDINGS_LIMIT + 5 });
  const result = await getRunFindings(PROJECT, RUN, client);
  assert.ok(result.ok && result.data);
  assert.deepEqual([result.data.total, result.data.truncated], [FINDINGS_LIMIT + 5, true]);
});

test('invalid persisted data is rejected instead of rendered', async () => {
  const { client } = fakeClient({ data: [{ ...FINDING_ROW, severity: 'catastrophic' }], count: 1 });
  const result = await getRunFindings(PROJECT, RUN, client);
  assert.equal(result.ok, false);
  assert.equal(result.error?.code, 'INVALID_FINDINGS_DATA');
});

test('pages load bounded and project-scoped', async () => {
  const page = {
    id: PAGE, run_id: RUN, url: 'https://example.test/', final_url: 'https://example.test/', http_status: 200,
    title: 'Home', meta_description: null, headings: [{ level: 1, text: 'Home' }], internal_link_count: 2,
    external_link_count: 1, word_count: 402, fetched_at: '2026-11-29T11:44:02Z',
  };
  const { client, calls } = fakeClient({ data: [page], count: 1 });
  const result = await getRunPages(PROJECT, RUN, client);

  assert.deepEqual(opsOf(calls[0], 'eq'), [['run_id', RUN], ['project_id', PROJECT]]);
  assert.deepEqual(opsOf(calls[0], 'range'), [[0, PAGES_LIMIT - 1]]);
  assert.ok(result.ok && result.data);
  assert.equal(result.data.items[0].wordCount, 402);
});

test('history is paged with a (created_at, id) cursor, so runs sharing a timestamp are not skipped', async () => {
  const rows = Array.from({ length: HISTORY_PAGE_SIZE + 1 }, (_, index) => ({
    ...RUN_ROW, id: `${RUN.slice(0, -2)}${String(index).padStart(2, '0')}`,
  }));
  const { client, calls } = fakeClient({ data: rows });
  const at = '2026-11-29T11:40:17.158364+00:00';
  const result = await getRunHistory(PROJECT, { createdAt: at, id: RUN }, client);

  assert.deepEqual(opsOf(calls[0], 'eq'), [['project_id', PROJECT]]);
  assert.deepEqual(opsOf(calls[0], 'order'), [['created_at', { ascending: false }], ['id', { ascending: false }]]);
  assert.deepEqual(opsOf(calls[0], 'limit'), [[HISTORY_PAGE_SIZE + 1]]);
  assert.deepEqual(opsOf(calls[0], 'or'), [[`created_at.lt."${at}",and(created_at.eq."${at}",id.lt.${RUN})`]]);
  assert.ok(result.ok && result.data);
  assert.equal(result.data.runs.length, HISTORY_PAGE_SIZE);
  assert.equal(result.data.hasMore, true);
});

test('a malformed history cursor is refused before any request', async () => {
  const { client, calls } = fakeClient({ data: [] });
  const result = await getRunHistory(PROJECT, { createdAt: '1) or (1=1', id: RUN }, client);
  assert.equal(result.ok, false);
  assert.equal(calls.length, 0);
});

test('database errors surface as errors, not empty results', async () => {
  const { client } = fakeClient({ data: null, error: { message: 'permission denied for table analysis_pages' } });
  const result = await getRunPages(PROJECT, RUN, client);
  assert.equal(result.ok, false);
  assert.equal(result.error?.code, 'PAGES_LOAD_FAILED');
});
