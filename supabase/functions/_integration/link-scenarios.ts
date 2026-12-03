// Scenarios for the local link-verification integration (link-replay.ts). Each scenario is one site
// run whose home page links to `links`; the status fetcher answers from `answers` (per "METHOD /path"
// or "/path", an array answers successive calls), and `crash` injects one worker crash.

export type Answer = { status: number; location?: string };

export type Scenario = {
  links: string[];
  answers: Record<string, Answer | Answer[]>;
  crash?: 'after_429_recorded' | 'after_first_record';
  cancelWhileAwaiting?: boolean;
  expect: {
    run: string;
    checks: Record<string, string>;
    sends?: string[];
    viaRedirect?: string[];
    twoObservationsApart?: string[];
  };
};

export const SCENARIOS: Record<string, Scenario> = {
  'confirm-404': {
    links: ['/gone'],
    answers: { '/gone': { status: 404 } },
    expect: {
      run: 'succeeded', checks: { '/gone': 'confirmed_broken:-' },
      sends: ['HEAD /gone', 'GET /gone', 'HEAD /gone', 'GET /gone'], twoObservationsApart: ['/gone'],
    },
  },
  'recover-200': {
    links: ['/flaky'],
    answers: { '/flaky': [{ status: 404 }, { status: 200 }] },
    expect: { run: 'succeeded', checks: { '/flaky': 'reachable:-' }, sends: ['HEAD /flaky', 'GET /flaky', 'HEAD /flaky'] },
  },
  'cancel-awaiting': {
    links: ['/gone'],
    answers: { '/gone': { status: 404 } },
    cancelWhileAwaiting: true,
    expect: { run: 'failed:RUN_CANCELLED', checks: { '/gone': 'unchecked:RUN_ENDED' }, sends: ['HEAD /gone', 'GET /gone'] },
  },
  'replay-429': {
    links: ['/a', '/b', '/c'],
    answers: { '/a': { status: 429 } },
    crash: 'after_429_recorded',
    expect: {
      run: 'succeeded', sends: ['HEAD /a'],
      checks: { '/a': 'rate_limited:-', '/b': 'unchecked:RATE_LIMITED', '/c': 'unchecked:RATE_LIMITED' },
    },
  },
  'crash-after-record': {
    links: ['/a', '/b'],
    answers: {},
    crash: 'after_first_record',
    expect: { run: 'succeeded', sends: ['HEAD /a', 'HEAD /b'], checks: { '/a': 'reachable:-', '/b': 'reachable:-' } },
  },
  'redirects': {
    links: ['/old', '/loop', '/out', '/moved', '/fallback'],
    answers: {
      '/old': { status: 301, location: '/missing' }, '/missing': { status: 404 },
      '/loop': { status: 301, location: '/loop2' }, '/loop2': { status: 301, location: '/loop' },
      '/out': { status: 302, location: 'https://elsewhere.example/landing?token=secret' },
      'HEAD /moved': [{ status: 301, location: '/x' }, { status: 301, location: '/y' }], '/x': { status: 404 }, '/y': { status: 404 },
      'HEAD /fallback': { status: 405 }, 'GET /fallback': { status: 302, location: '/landing' }, 'GET /landing': { status: 200 },
    },
    expect: {
      run: 'succeeded', viaRedirect: ['/old'], twoObservationsApart: ['/old'],
      checks: {
        '/old': 'confirmed_broken:-', '/loop': 'inconclusive:REDIRECT_LOOP', '/out': 'out_of_scope:-',
        '/moved': 'inconclusive:DESTINATION_CHANGED', '/fallback': 'redirected:-',
      },
    },
  },
};
