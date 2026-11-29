import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FirecrawlApiError } from '../supabase/functions/_shared/firecrawl-errors.ts';
import { reportedCredits } from '../supabase/functions/_shared/firecrawl-usage.ts';
import { AnalysisError, failureReason } from '../supabase/functions/_shared/analysis/errors.ts';
import { evaluatePage } from '../supabase/functions/_shared/analysis/rules.ts';
import { buildPageSnapshot, type PageSnapshot } from '../supabase/functions/_shared/analysis/snapshot.ts';
import { dispatchPending } from '../supabase/functions/_shared/analysis/dispatch.ts';
import {
  type AnalysisStore,
  type DispatchRow,
  RunFinishedError,
  type RunStage,
  type RunStatus,
} from '../supabase/functions/_shared/analysis/store.ts';
import { markRunFailed, runAnalysis, type StepRunner, type WorkerDeps } from '../supabase/functions/_shared/analysis/worker.ts';

const RUN = '11111111-1111-4111-8111-111111111111';
const HOME = 'https://mafazstudios.netlify.app/';

const GOOD_PAGE = {
  markdown: '# Mafaz Studios\n\nWe build apps and websites for startups. '.repeat(20) + '\n## Services\n### Web',
  links: ['https://mafazstudios.netlify.app/work', '/contact', 'https://github.com/x'],
  title: 'Mafaz Studios — App & Web Development',
  metaDescription: 'Mafaz Studios designs and builds web and mobile apps for startups and growing businesses worldwide.',
  httpStatus: 200,
  finalUrl: HOME,
  creditsUsed: null as number | null,
};

const ALLOWED: Record<string, string[]> = {
  'queued/queued': ['running/fetching', 'failed/failed'],
  'running/fetching': ['running/analysing', 'failed/failed'],
  'running/analysing': ['running/saving', 'failed/failed'],
  'running/saving': ['succeeded/completed', 'failed/failed'],
};

class MemoryStore implements AnalysisStore {
  status: RunStatus = 'queued';
  stage: RunStage = 'queued';
  error: { code?: string; message?: string } = {};
  pages = new Map<string, { id: string; snapshot: PageSnapshot }>();
  findings = new Map<string, unknown[]>();
  usage = new Map<string, { outcome: string; credits: number | null }>();
  verified = true;
  outbox: (DispatchRow & { status: string })[] = [];

  async transition(_runId: string, status: RunStatus, stage: RunStage, code?: string, message?: string) {
    const from = `${this.status}/${this.stage}`;
    const to = `${status}/${stage}`;
    if (from === to) return;
    if (this.status === 'succeeded' || this.status === 'failed') throw new RunFinishedError();
    if (!ALLOWED[from]?.includes(to)) throw new Error(`invalid transition ${from} -> ${to}`);
    this.status = status;
    this.stage = stage;
    if (status === 'failed') this.error = { code, message };
  }
  async loadTarget(runId: string) {
    return {
      runId, projectId: 'p', organizationId: 'o', domain: 'mafazstudios.netlify.app',
      normalizedUrl: 'https://mafazstudios.netlify.app', verified: this.verified, archived: false,
    };
  }
  async findPage(_runId: string, url: string) {
    return this.pages.get(url) ?? null;
  }
  async savePage(_runId: string, url: string, snapshot: PageSnapshot, credits: number | null, key: string) {
    if (this.status !== 'running') throw new RunFinishedError();
    const existing = this.pages.get(url);
    if (!existing) this.pages.set(url, { id: `page-${this.pages.size + 1}`, snapshot });
    if (!this.usage.has(key)) this.usage.set(key, { outcome: 'succeeded', credits });
    return this.pages.get(url)!.id;
  }
  async recordFailedRequest(_runId: string, key: string) {
    if (!this.usage.has(key)) this.usage.set(key, { outcome: 'failed', credits: null });
  }
  async replaceFindings(_runId: string, pageId: string, findings: unknown[]) {
    if (this.status !== 'running') throw new RunFinishedError();
    this.findings.set(pageId, findings);
    return findings.length;
  }
  async claimDispatches() {
    return this.outbox.filter((row) => row.status === 'pending');
  }
  lastDispatchError: string | undefined;
  async settleDispatch(outboxId: string, sent: boolean, error?: string) {
    const row = this.outbox.find((candidate) => candidate.outboxId === outboxId)!;
    row.status = sent ? 'sent' : 'pending';
    if (!sent) this.lastDispatchError = error;
  }
  async failStaleRuns() {
    return 0;
  }
}

class NonRetriable extends Error {}

/** Like Inngest: completed steps are memoized and replayed, and values pass through JSON. */
function memoizingStep(memo = new Map<string, string>()): StepRunner & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    async run<T>(id: string, fn: () => Promise<T>): Promise<T> {
      if (memo.has(id)) return JSON.parse(memo.get(id)!) as T;
      calls.push(id);
      const value = await fn();
      memo.set(id, JSON.stringify(value ?? null));
      return JSON.parse(memo.get(id)!) as T;
    },
  };
}

function deps(store: MemoryStore, scrape: WorkerDeps['scrape']): WorkerDeps & { scrapes: number } {
  const wrapped = {
    scrapes: 0,
    store,
    scrape: async (url: string) => {
      wrapped.scrapes += 1;
      return scrape(url);
    },
    validatePublicUrl: async (url: string) => url,
    nonRetriable: (error: AnalysisError) => new NonRetriable(error.message),
  };
  return wrapped;
}

test('a run moves through every persisted stage and saves page and findings', async () => {
  const store = new MemoryStore();
  const d = deps(store, async () => ({ ...GOOD_PAGE, creditsUsed: 1 }));
  const result = await runAnalysis({ runId: RUN, attempt: 0 }, memoizingStep(), d);

  assert.equal(result.outcome, 'succeeded');
  assert.deepEqual([store.status, store.stage], ['succeeded', 'completed']);
  assert.equal(store.pages.size, 1);
  assert.equal([...store.usage.values()][0].credits, 1);
  assert.deepEqual(store.findings.get('page-1'), evaluatePage(store.pages.get(HOME)!.snapshot));
});

test('a retry after the page was saved does not call Firecrawl again', async () => {
  const store = new MemoryStore();
  const memo = new Map<string, string>();
  let failSave = true;
  const original = store.replaceFindings.bind(store);
  store.replaceFindings = async (...args) => {
    if (failSave) {
      failSave = false;
      throw new Error('database blip');
    }
    return original(...args);
  };
  const d = deps(store, async () => GOOD_PAGE);

  await assert.rejects(runAnalysis({ runId: RUN, attempt: 0 }, memoizingStep(memo), d), /database blip/);
  const second = memoizingStep(memo);
  const result = await runAnalysis({ runId: RUN, attempt: 1 }, second, d);

  assert.equal(result.outcome, 'succeeded');
  assert.equal(d.scrapes, 1);
  assert.deepEqual(second.calls, ['save-results', 'complete']);
});

test('if Inngest lost a step result, the saved page is reused instead of re-fetching', async () => {
  const store = new MemoryStore();
  const d = deps(store, async () => GOOD_PAGE);
  await runAnalysis({ runId: RUN, attempt: 0 }, memoizingStep(), d);
  store.status = 'running';
  store.stage = 'fetching';
  await runAnalysis({ runId: RUN, attempt: 1 }, memoizingStep(), d);

  assert.equal(d.scrapes, 1);
  assert.equal(store.usage.size, 1);
});

test('a run ended by the stale-run reaper is skipped without fetching', async () => {
  const store = new MemoryStore();
  store.status = 'failed';
  store.stage = 'failed';
  const d = deps(store, async () => GOOD_PAGE);

  assert.deepEqual(await runAnalysis({ runId: RUN, attempt: 0 }, memoizingStep(), d), {
    outcome: 'skipped', reason: 'run_finished',
  });
  assert.equal(d.scrapes, 0);
});

test('a run ended mid-way stops without retrying', async () => {
  const store = new MemoryStore();
  const d = deps(store, async () => {
    store.status = 'failed';
    store.stage = 'failed';
    return GOOD_PAGE;
  });

  await assert.rejects(runAnalysis({ runId: RUN, attempt: 0 }, memoizingStep(), d), NonRetriable);
});

test('non-retryable Firecrawl errors stop retries and are recorded as a provider request', async () => {
  const store = new MemoryStore();
  const d = deps(store, async () => {
    throw new FirecrawlApiError('FIRECRAWL_CREDITS_EXHAUSTED', 'No credits left.', 502);
  });

  await assert.rejects(runAnalysis({ runId: RUN, attempt: 0 }, memoizingStep(), d), (error: unknown) => {
    assert.ok(error instanceof NonRetriable);
    assert.deepEqual(failureReason(error), { code: 'FIRECRAWL_CREDITS_EXHAUSTED', message: 'No credits left.' });
    return true;
  });
  assert.deepEqual([...store.usage.values()], [{ outcome: 'failed', credits: null }]);
});

test('retryable errors are rethrown for Inngest to retry, and network failures are not billed', async () => {
  const store = new MemoryStore();
  const d = deps(store, async () => {
    throw new FirecrawlApiError('FIRECRAWL_NETWORK_ERROR', 'Could not connect.', 502);
  });

  await assert.rejects(runAnalysis({ runId: RUN, attempt: 0 }, memoizingStep(), d), (error: unknown) =>
    error instanceof AnalysisError && error.retryable);
  assert.equal(store.usage.size, 0);
});

test('a homepage that redirects off the verified domain fails without saving', async () => {
  const store = new MemoryStore();
  const d = deps(store, async () => ({ ...GOOD_PAGE, finalUrl: 'https://attacker.example/' }));

  await assert.rejects(runAnalysis({ runId: RUN, attempt: 0 }, memoizingStep(), d), NonRetriable);
  assert.equal(store.pages.size, 0);
});

test('a project that lost verification is not fetched', async () => {
  const store = new MemoryStore();
  store.verified = false;
  const d = deps(store, async () => GOOD_PAGE);

  await assert.rejects(runAnalysis({ runId: RUN, attempt: 0 }, memoizingStep(), d), NonRetriable);
  assert.equal(d.scrapes, 0);
});

test('markRunFailed records the reason and ignores runs that already finished', async () => {
  const store = new MemoryStore();
  await markRunFailed(store, RUN, { code: 'FIRECRAWL_TIMEOUT', message: 'Timed out.' });
  assert.deepEqual([store.status, store.error.code], ['failed', 'FIRECRAWL_TIMEOUT']);
  store.status = 'succeeded';
  store.stage = 'completed';
  await markRunFailed(store, RUN, { code: 'X', message: 'y' });
  assert.equal(store.status, 'succeeded');
});

test('failure reasons survive Inngest error serialization', () => {
  const serialized = new Error(new AnalysisError('FIRECRAWL_RATE_LIMITED', 'Slow down.', true).message);
  assert.deepEqual(failureReason(serialized), { code: 'FIRECRAWL_RATE_LIMITED', message: 'Slow down.' });
  assert.equal(failureReason(new Error('boom')).code, 'ANALYSIS_FAILED');
});

test('the snapshot counts links and words without storing page content', () => {
  const snapshot = buildPageSnapshot(GOOD_PAGE, HOME);
  assert.equal(snapshot.internal_link_count, 2);
  assert.equal(snapshot.external_link_count, 1);
  assert.ok(snapshot.word_count > 150);
  assert.deepEqual(snapshot.headings.map((heading) => heading.level), [1, 2, 3]);
  assert.equal(Object.hasOwn(snapshot, 'markdown'), false);
});

test('rules report real problems and nothing for a healthy page', () => {
  assert.deepEqual(evaluatePage(buildPageSnapshot(GOOD_PAGE, HOME)), []);
  const broken = buildPageSnapshot({
    ...GOOD_PAGE, title: null, metaDescription: null, httpStatus: 404,
    markdown: '## Only a subheading\n#### Skipped', links: [],
  }, HOME);
  assert.deepEqual(evaluatePage(broken).map((finding) => finding.rule_id), [
    'availability.http_error', 'metadata.title.missing', 'metadata.description.missing',
    'headings.h1.missing', 'headings.level_skipped', 'links.internal.none', 'content.thin',
  ]);
  assert.equal(evaluatePage(broken)[0].severity, 'critical');
});

test('rules are deterministic', () => {
  const snapshot = buildPageSnapshot({ ...GOOD_PAGE, title: 'Hi' }, HOME);
  assert.deepEqual(evaluatePage(snapshot), evaluatePage(snapshot));
});

test('credits are recorded only when Firecrawl reports them', () => {
  assert.equal(reportedCredits({ success: true, data: { markdown: '' } }), null);
  assert.equal(reportedCredits({ success: true, creditsUsed: 1, data: {} }), 1);
  assert.equal(reportedCredits({ data: { metadata: { creditsUsed: 2 } } }), 2);
  assert.equal(reportedCredits({ creditsUsed: 'one' }), null);
});

test('the outbox dispatcher sends with the stable event ID and keeps failed sends pending', async () => {
  const store = new MemoryStore();
  store.outbox = [
    { outboxId: 'o1', runId: RUN, projectId: 'p', eventName: 'analysis/run.requested', eventId: `analysis-run-${RUN}`, attempts: 1, status: 'pending' },
    { outboxId: 'o2', runId: 'r2', projectId: 'p2', eventName: 'analysis/run.requested', eventId: 'analysis-run-r2', attempts: 1, status: 'pending' },
  ];
  const sent: string[] = [];
  const summary = await dispatchPending(store, async (event) => {
    if (event.data.runId === 'r2') throw new Error('Inngest unreachable, key=FAKE_TEST_VALUE_0000');
    sent.push(event.id);
  });

  assert.deepEqual(summary, { claimed: 2, sent: 1, failed: 1 });
  assert.deepEqual(sent, [`analysis-run-${RUN}`]);
  assert.deepEqual(store.outbox.map((row) => row.status), ['sent', 'pending']);
  assert.equal(store.lastDispatchError, 'Inngest unreachable, key [redacted]');
});
