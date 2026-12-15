// Server-side checks on competitive strategy advice (M9). On top of the usual checks (known references, no unsupported
// figures, guarantees or unavailable metrics), every sentence passes competitorClaim, and everything offered for use
// (improvements, briefs, differentiation) is refused when it repeats a competitor's wording. The comparison (CM1) is
// always a source; the deterministic opportunities remain the source of truth.
import { competitorClaim, copyCheck } from './competitor-claims.ts';
import type { Evidence } from './evidence.ts';
import type { AiOutput } from './schemas.ts';
import { checkBrief, Checker, type Validated } from './validate.ts';

const HORIZONS = ['now', 'week', 'month'] as const;
const PRIORITIES = ['high', 'medium', 'low'] as const;

export function validateCompetitive(raw: AiOutput<'competitive'>, evidence: Evidence): Validated<'competitive'> {
  const external = evidence.external ?? { names: [], slogans: [], texts: [] };
  const own = [...evidence.pages.values()].flatMap((page) => [page.title, page.description, page.h1].filter((value): value is string => value !== null));
  const copied = copyCheck(external.texts, external.slogans, own);
  const check = new Checker(evidence, competitorClaim(external.names));
  check.refs(['CM1']);
  const original = (title: string, ...texts: string[]): boolean => {
    if (!texts.some(copied)) return true;
    check.note('copied_text');
    check.reject(title, "repeats a competitor's wording");
    return false;
  };

  const differentiation = check.list(raw.differentiation, (item) => {
    const refs = check.valid(item.evidence);
    const idea = check.prose(item.idea);
    const why = check.prose(item.why);
    if (!idea || !why) return check.reject(item.idea, 'removed by the claim checks');
    if (refs.length === 0) return check.reject(item.idea, 'no valid evidence reference');
    return original(item.idea, item.idea) ? { idea, why, evidence: check.refs(refs) } : null;
  });
  const improvements = check.list(raw.improvements, (item) => (original(item.title, item.title, item.improvement) ? check.recommendation(item) : null))
    .sort((a, b) => HORIZONS.indexOf(a.horizon) - HORIZONS.indexOf(b.horizon) || PRIORITIES.indexOf(a.priority) - PRIORITIES.indexOf(b.priority));
  const briefs = check.list(raw.briefs, (brief) =>
    (original(brief.title, brief.title, brief.cta, ...brief.outline, ...brief.questions) ? checkBrief(check, brief) : null));
  return check.result<'competitive'>({
    summary: check.prose(raw.summary) || 'See the comparison in the evidence.',
    summary_refs: check.refs([...raw.summary_refs, 'CM1']),
    positioning: check.list(raw.positioning, (item) => check.pointed(item)),
    differentiation, improvements, briefs,
    cannot_tell: raw.cannot_tell.map((item) => check.prose(item, () => null)).filter(Boolean),
  });
}
