// Server-side checks on recovery advice (M8). On top of the usual checks (known references, no unsupported figures,
// guarantees or unavailable metrics), every sentence passes recoveryAttribution: no ranking factors, no claims about
// what an update targets, no penalty except as a check, no competitor or revenue claims, no recovery timeline, and no
// unhedged cause. Hypotheses must be worded as hypotheses. The update (U1) and the assessment (A1) are always sources.
// These checks are heuristic (regular expressions); the deterministic assessment remains the source of truth.
import { isHedged, recoveryAttribution } from './claims.ts';
import type { Evidence } from './evidence.ts';
import type { AiOutput } from './schemas.ts';
import { Checker, type Validated } from './validate.ts';

export function validateRecovery(raw: AiOutput<'recovery'>, evidence: Evidence): Validated<'recovery'> {
  const check = new Checker(evidence, recoveryAttribution);
  check.refs(['U1', 'A1']);
  const hypotheses = raw.hypotheses.flatMap((item) => {
    const refs = check.valid(item.evidence);
    const hypothesis = check.prose(item.hypothesis);
    const howToCheck = check.prose(item.how_to_check);
    if (!hypothesis || !howToCheck) return check.reject(item.hypothesis, 'removed by the claim checks') ?? [];
    if (!isHedged(hypothesis)) {
      check.note('cause_attribution');
      return check.reject(item.hypothesis, 'an explanation stated as fact') ?? [];
    }
    if (refs.length === 0) return check.reject(item.hypothesis, 'no valid evidence reference') ?? [];
    return [{ hypothesis, how_to_check: howToCheck, evidence: check.refs(refs) }];
  });
  const actions = raw.actions.flatMap((item) => {
    const refs = check.valid(item.evidence);
    const fields = { title: check.prose(item.title), action: check.prose(item.action), why: check.prose(item.why),
      verification: check.prose(item.verification) };
    if (refs.length === 0) return check.reject(item.title, 'no valid evidence reference') ?? [];
    const emptied = Object.entries(fields).find(([, value]) => value.length === 0);
    if (emptied) return check.reject(item.title, `${emptied[0]} removed by the claim checks`) ?? [];
    return [{ ...fields, priority: item.priority, evidence: check.refs(refs) }];
  });
  return check.result<'recovery'>({
    summary: check.prose(raw.summary) || 'See the assessment figures in the evidence.',
    summary_refs: check.refs([...raw.summary_refs, 'A1']),
    facts: check.list(raw.facts, (item) => check.pointed(item)),
    hypotheses,
    actions,
    cannot_tell: raw.cannot_tell.map((item) => check.prose(item, () => null)).filter(Boolean),
  });
}
