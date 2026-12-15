import { readFileSync } from 'node:fs';

// Algorithm update reads for the signed-in E2E and design specs (test-only). The detail is a real response of
// public.seo_search_update for the SYNTHETIC validation project "decline" (scripts/updates-local.ts); its traffic is
// synthetic and the update record is Google's May 2026 core update. The timeline adds one ongoing update (pending).

type Args = Record<string, unknown>;
export const DETAIL = JSON.parse(readFileSync(new URL('./search-updates/detail-synthetic-decline.json', import.meta.url), 'utf8')) as {
  update: Record<string, unknown> & { id: string }; assessment: Record<string, unknown> & { result: { headline: unknown } };
};
export const UPDATE_ID = DETAIL.update.id;
const ONGOING_ID = '7a000000-0000-4000-8000-000000000001';

function summary(assessment: Record<string, unknown> & { result: { headline: unknown } }) {
  const { outcome, stage, detail, assessed_at, engine_version, update_revision, data_through, window_days } = assessment;
  return { outcome, stage, detail, assessed_at, engine_version, update_revision, data_through, window_days, headline: assessment.result.headline };
}

function list() {
  const u = DETAIL.update;
  const ongoing = { ...u, id: ONGOING_ID, title: 'December 2026 core update', status: 'ongoing', start_date: '2026-11-24', end_date: null,
    started_at: '2026-11-24T17:00:00Z', ended_at: null, revision: 1, revised_at: null,
    assessment: { outcome: 'pending', stage: 'preliminary', detail: 'The rollout is still in progress according to Google.', assessed_at: '2026-12-14T09:00:00Z',
      engine_version: 'impact-v2', update_revision: 1, data_through: '2026-12-11', window_days: 14, headline: null } };
  const pick = ({ id, kind, title, status, severity, start_date, end_date, started_at, ended_at, source_url, docs_url, revision, revised_at, last_seen_at }: Record<string, unknown>) =>
    ({ id, kind, title, status, severity, start_date, end_date, started_at, ended_at, source_url, docs_url, revision, revised_at, last_seen_at });
  return { status: 'ok', sync: { last_attempt_at: '2026-12-14T09:00:00Z', last_success_at: '2026-12-14T09:00:00Z', last_status: 'succeeded',
    last_error_code: null, items_seen: 12, inserted: 0, revised: 0 }, data_range: { first_day: '2025-10-08', last_day: '2026-12-11' },
  updates: [{ ...pick(ongoing), assessment: ongoing.assessment }, { ...pick(u), assessment: summary(DETAIL.assessment) }] };
}

/** The answer to one algorithm-update RPC, or null when the function is not one of them. */
export function updatesRpc(fn: string, args: Args): unknown {
  if (fn === 'seo_search_updates') return list();
  if (fn === 'seo_search_update') return args.p_update_id === UPDATE_ID ? DETAIL : { status: 'not_found' };
  return null;
}
