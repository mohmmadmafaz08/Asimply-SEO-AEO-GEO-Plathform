// Synthetic link checks of the fixture site run (tests only, never app code). Addresses are already in their
// masked display form, as the server returns them. The outcomes cover every group, including the ones that must
// never be called broken (401, 403, 429, 503, timeouts).
import type { LinkTarget } from '../../src/lib/api/auditLinkSchemas.ts';

export const SITE_RUN = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
export const SITE_PAGE = '33333333-3333-4333-8333-333333333333';
const HOME = '11111111-1111-4111-8111-111111111111';

const BASE = 'https://fixture.example';

function target(id: number, path: string, overrides: Partial<LinkTarget>): LinkTarget {
  return {
    id, url: `${BASE}${path}`, state: 'done', outcome: 'reachable', error_code: null, http_status: 200, final_url: `${BASE}${path}`,
    broken_via_redirect: null, requests: 1, observations: 1, referring_pages: 1, ...overrides,
  };
}

export const siteLinkTargets: LinkTarget[] = [
  target(101, '/about', { referring_pages: 2 }),
  target(102, '/old-offer', { outcome: 'confirmed_broken', http_status: 404, broken_via_redirect: false, requests: 2, observations: 2, referring_pages: 2 }),
  target(103, '/moved', { outcome: 'confirmed_broken', http_status: 410, final_url: `${BASE}/gone`, broken_via_redirect: true, requests: 2, observations: 2 }),
  target(104, '/members', { outcome: 'access_restricted', http_status: 403, error_code: 'ACCESS_RESTRICTED' }),
  target(105, '/account/reset?token=***', { outcome: 'access_restricted', http_status: 401, error_code: 'ACCESS_RESTRICTED' }),
  target(106, '/busy', { outcome: 'rate_limited', http_status: 429, error_code: 'RATE_LIMITED' }),
  target(107, '/status', { outcome: 'temporarily_unreachable', http_status: 503, error_code: 'SERVER_ERROR' }),
  target(108, '/slow', { outcome: 'temporarily_unreachable', http_status: null, final_url: null, error_code: 'WEBSITE_TIMEOUT' }),
  target(109, '/blog', { outcome: 'redirected', http_status: 200, final_url: `${BASE}/blog/` }),
  target(110, '/private/', { outcome: 'robots_blocked', http_status: null, final_url: null, requests: 0, observations: 0 }),
  target(111, '/archive/2019', { outcome: 'budget_skipped', http_status: null, final_url: null, error_code: 'REQUEST_LIMIT', requests: 0, observations: 0 }),
  target(112, '/odd', { outcome: 'inconclusive', http_status: 404, error_code: 'DESTINATION_CHANGED', requests: 2, observations: 2 }),
];

/** The fetched pages of the site run, in the order they link to targets. */
const REFERRERS = [
  { id: HOME, url: `${BASE}/`, http_status: 200, title: 'Fixture website', occurrences: 2 },
  { id: SITE_PAGE, url: `${BASE}/services`, http_status: 200, title: 'Services', occurrences: 1 },
];

export const referrersOf = (checkId: number) => REFERRERS.slice(0, siteLinkTargets.find((item) => item.id === checkId)?.referring_pages ?? 0);

/** Exact counts per stored outcome, as audit_run_overview returns them (unchecked: no outcome, unchecked or budget_skipped). */
export function linkTargetCounts(targets: LinkTarget[]) {
  const byOutcome = targets.reduce<Record<string, number>>((acc, item) => ({ ...acc, [item.outcome ?? 'open']: (acc[item.outcome ?? 'open'] ?? 0) + 1 }), {});
  const unchecked = targets.filter((item) => item.outcome === null || ['budget_skipped', 'unchecked'].includes(item.outcome)).length;
  const requested = targets.filter((item) => item.requests > 0).length;
  return { total: targets.length, checked: targets.length - unchecked, unchecked, requested, by_outcome: byOutcome };
}
