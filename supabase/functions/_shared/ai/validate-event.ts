// Server-side checks on an event explanation (M7). On top of the usual checks (known references, no unsupported figures,
// guarantees or unavailable metrics), every explanatory sentence that states a cause without hedging, or names an
// external cause Asimply cannot observe (algorithm updates, competitors, seasonality), is removed. Possible
// explanations must be worded as hypotheses and are withheld otherwise. The event itself (E1) is always a source.
import { causeAttribution, isHedged } from './claims.ts';
import type { Evidence } from './evidence.ts';
import type { AiOutput } from './schemas.ts';
import { Checker, type Validated } from './validate.ts';

export function validateEvent(raw: AiOutput<'event'>, evidence: Evidence, subjectRef: string): Validated<'event'> {
  const check = new Checker(evidence, causeAttribution);
  check.refs([subjectRef]);
  const explanations = raw.possible_explanations.flatMap((item) => {
    const evidenceRefs = check.valid(item.evidence);
    // Hypotheses may name a cause, but only hedged; the other claim checks still apply.
    const explanation = check.prose(item.explanation, () => null);
    const howToCheck = check.prose(item.how_to_check);
    if (!explanation || !howToCheck) return check.reject(item.explanation, 'removed by the claim checks') ?? [];
    if (!isHedged(explanation)) {
      check.note('cause_attribution');
      return check.reject(item.explanation, 'a cause stated as fact') ?? [];
    }
    return [{ explanation, how_to_check: howToCheck, evidence: check.refs(evidenceRefs) }];
  });
  return check.result<'event'>({
    what_happened: check.prose(raw.what_happened) || 'See the detected change and its figures in the evidence.',
    what_happened_refs: check.refs([...raw.what_happened_refs, subjectRef]),
    timing: check.prose(raw.timing),
    affected: check.list(raw.affected, (item) => check.pointed(item)),
    evidence_points: check.list(raw.evidence_points, (item) => check.pointed(item)),
    possible_explanations: explanations,
    next_steps: check.list(raw.next_steps, (item) => check.recommendation(item)),
    unknowns: raw.unknowns.map((item) => check.prose(item, () => null)).filter(Boolean),
  });
}
