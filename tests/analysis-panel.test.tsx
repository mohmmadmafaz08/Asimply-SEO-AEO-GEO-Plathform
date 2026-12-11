import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { AnalysisPanelView, type AnalysisPanelViewProps } from '../src/features/analysis/AnalysisPanelView.tsx';
import { analysisView } from '../src/features/analysis/stages.ts';
import { pollInterval } from '../src/features/analysis/useAnalysisRuns.ts';
import { siteAnalysisOffered } from '../src/features/analysis/siteAnalysisFlag.ts';
import { AuditHeader } from '../src/features/audit/components/AuditHeader.tsx';
import { type AnalysisRun, summarizeRuns } from '../src/lib/api/analysisApi.ts';

// The three production runs for mafazstudios.netlify.app looked exactly like this.
const SUCCEEDED: AnalysisRun = {
  id: 'c14ac915-efc6-4aab-9017-e95d3a9e37fd',
  scope: 'homepage',
  pageLimit: 1,
  status: 'succeeded',
  stage: 'completed',
  pagesDone: 1,
  findingsCount: 0,
  errorCode: null,
  errorMessage: null,
  createdAt: '2026-11-29T11:43:56.309Z',
  startedAt: '2026-11-29T11:43:58.217Z',
  finishedAt: '2026-11-29T11:44:05.334Z',
};

function run(overrides: Partial<AnalysisRun>): AnalysisRun {
  return { ...SUCCEEDED, id: `run-${Math.random()}`, ...overrides };
}

function render(runs: AnalysisRun[], overrides: Partial<AnalysisPanelViewProps> = {}) {
  return renderToStaticMarkup(
    <MemoryRouter>
      <AnalysisPanelView
        summary={summarizeRuns(runs)}
        canStart
        starting={false}
        startError={null}
        onStart={() => undefined}
        auditHref="/app/p/project/audit"
        severity={{ critical: 0, high: 0, medium: 0, low: 0, total: 0 }}
        {...overrides}
      />
    </MemoryRouter>,
  );
}

function stageStates(html: string): string[] {
  return [...html.matchAll(/data-state="(done|current|pending)"/g)].map((match) => match[1]);
}

test('a succeeded run marks all five stages completed and shows the success state', () => {
  const html = render([SUCCEEDED]);

  assert.deepEqual(stageStates(html), ['done', 'done', 'done', 'done', 'done']);
  assert.match(html, /Analysis completed successfully/);
  assert.match(html, /data-testid="pages-analysed">1</);
  assert.match(html, /Issues detected/);
  assert.match(html, /Last analysed/);
  assert.match(html, /dateTime="2026-11-29T11:44:05.334Z"/);
  assert.match(html, /Run again/);
  assert.doesNotMatch(html, /Start analysis/);
});

test('zero findings is a successful result, not a failure', () => {
  const html = render([SUCCEEDED]);

  assert.equal(analysisView(summarizeRuns([SUCCEEDED])).kind, 'succeeded');
  assert.match(html, /data-testid="issues-detected">None detected by the homepage checks</);
  assert.doesNotMatch(html, /Analysis failed/);
  assert.doesNotMatch(html, /role="alert"/);
});

test('a run whose intermediate stages were never observed still renders as completed', () => {
  // The UI last polled the run while it was "analysing"; the next read returns the
  // persisted final state. Only the final state decides what is shown.
  const seenWhileRunning = render([run({ id: 'same', status: 'running', stage: 'analysing', finishedAt: null })]);
  assert.deepEqual(stageStates(seenWhileRunning), ['done', 'done', 'current', 'pending', 'pending']);

  const afterFinish = render([run({ id: 'same' })]);
  assert.deepEqual(stageStates(afterFinish), ['done', 'done', 'done', 'done', 'done']);
  assert.match(afterFinish, /Analysis completed successfully/);
});

test('the Run again button is never shown next to an in-progress stage list', () => {
  for (const html of [render([SUCCEEDED]), render([run({ status: 'running', stage: 'saving', finishedAt: null })])]) {
    const hasRunAgain = /Run again/.test(html);
    const hasCurrent = stageStates(html).includes('current');
    assert.ok(!(hasRunAgain && hasCurrent), 'Run again must not appear while a stage is in progress');
  }
});

test('an active run shows its persisted stage and keeps the last success separate', () => {
  const html = render([run({ status: 'running', stage: 'fetching', finishedAt: null }), SUCCEEDED]);

  assert.deepEqual(stageStates(html).slice(0, 5), ['done', 'current', 'pending', 'pending', 'pending']);
  assert.match(html, /Latest successful analysis/);
  assert.doesNotMatch(html, /Analysis completed successfully/);
  assert.doesNotMatch(html, /Run again/);
});

test('a queued run shows only the queued stage in progress', () => {
  const html = render([run({ status: 'queued', stage: 'queued', startedAt: null, finishedAt: null })]);
  assert.deepEqual(stageStates(html), ['current', 'pending', 'pending', 'pending', 'pending']);
});

test('a failed run shows the error with a retry, and the previous success separately', () => {
  const failed = run({
    status: 'failed', stage: 'failed', errorCode: 'FIRECRAWL_TIMEOUT',
    errorMessage: 'The Firecrawl scrape request timed out.', pagesDone: 0,
  });
  const html = render([failed, SUCCEEDED]);

  assert.match(html, /Analysis failed/);
  assert.match(html, /The Firecrawl scrape request timed out\./);
  assert.match(html, /FIRECRAWL_TIMEOUT/);
  assert.match(html, /Retry analysis/);
  assert.match(html, /Latest successful analysis/);
  assert.doesNotMatch(html, /Analysis completed successfully/);
});

test('a newer success hides an older failure', () => {
  const html = render([SUCCEEDED, run({ status: 'failed', stage: 'failed', errorCode: 'X', errorMessage: 'old' })]);
  assert.match(html, /Analysis completed successfully/);
  assert.doesNotMatch(html, /Analysis failed/);
});

test('subsequent runs: the newest success is the one shown', () => {
  const older = run({ finishedAt: '2026-11-29T11:40:17.158Z', pagesDone: 1 });
  const html = render([SUCCEEDED, older]);
  assert.match(html, /dateTime="2026-11-29T11:44:05.334Z"/);
  assert.doesNotMatch(html, /dateTime="2026-11-29T11:40:17.158Z"/);
});

test('no runs shows a start action; viewers see no action', () => {
  assert.match(render([]), /Start analysis/);
  const viewer = render([], { canStart: false });
  assert.doesNotMatch(viewer, /Start analysis/);
  assert.match(viewer, /Ask an owner, admin or editor/);
  assert.doesNotMatch(render([SUCCEEDED], { canStart: false }), /Run again/);
});

test('polling runs only while a run is active and stops on the final state', () => {
  assert.equal(pollInterval(summarizeRuns([run({ status: 'running', stage: 'analysing', finishedAt: null })])), 3000);
  assert.equal(pollInterval(summarizeRuns([SUCCEEDED])), false);
  assert.equal(pollInterval(summarizeRuns([run({ status: 'failed', stage: 'failed', errorCode: 'X' })])), false);
  assert.equal(pollInterval(undefined), false);
});

test('a successful run links to the Website Audit and summarises severities when there are issues', () => {
  const html = render([run({ findingsCount: 3 })], { severity: { critical: 1, high: 0, medium: 1, low: 1, total: 3 } });
  assert.match(html, /href="\/app\/p\/project\/audit"[^>]*>View Website Audit</);
  assert.match(html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' '), /Critical 1 High 0 Medium 1 Low 1/);
  assert.doesNotMatch(html, /detailed findings view is not available/);
});

test('zero findings shows no severity summary, and an unavailable summary is simply omitted', () => {
  assert.doesNotMatch(render([SUCCEEDED]), /Issues by severity/);
  const unavailable = render([SUCCEEDED], { severity: undefined });
  assert.doesNotMatch(unavailable, /Issues by severity|Loading severity summary/);
  assert.match(render([SUCCEEDED], { severity: null }), /Loading severity summary/);
});
test('the full-site button appears only when the build offers it, and is disabled while a run is active', () => {
  const header = (onStartSite?: () => void, runs: AnalysisRun[] = [SUCCEEDED]) => renderToStaticMarkup(
    <MemoryRouter>
      <AuditHeader domain="example.com" summary={summarizeRuns(runs)} viewedRun={null} isHistorical={false} latestHref="#" historyHref="#"
        canStart starting={false} startError={null} onStart={() => undefined} onStartSite={onStartSite} />
    </MemoryRouter>,
  );
  assert.doesNotMatch(header(), /Analyse full site/);
  assert.match(header(() => undefined), /Analyse full site/);
  assert.match(header(() => undefined, [run({ status: 'running', stage: 'fetching', finishedAt: null })]),
    /<button[^>]*disabled=""[^>]*>(?:(?!<\/button>).)*Analyse full site/);
  assert.equal(siteAnalysisOffered, false);
});