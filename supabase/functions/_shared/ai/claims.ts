// Claim checks on model text. A valid evidence reference does not prove a sentence true, so sentences that state
// metrics Asimply does not have (search volume, keyword difficulty), promise outcomes, invent business credentials or
// use figures that appear nowhere in the evidence are removed; proposed website copy that does so is rejected outright.

export type ClaimProblem = 'unavailable_metric' | 'guarantee' | 'unsupported_figure' | 'invented_credential' | 'markup' | 'cause_attribution'
  | 'competitor_claim' | 'copied_text';

const UNAVAILABLE_METRIC = [
  /\bsearch\s+volumes?\b/i, /\bmonthly\s+searches\b/i, /\bsearches\s+(per|a|each)\s+month\b/i, /\bkeyword\s+difficulty\b/i,
  /\b(cpc|cost[-\s]per[-\s]click)\b/i, /\bdomain\s+(authority|rating)\b/i, /\bbacklinks?\s+(count|profile)\b/i,
  /\bcompetitors?\s+(rank|ranks|ranking|get|gets|receive)\b/i,
];
const GUARANTEE = [
  /\bguarantee[sd]?\b/i, /\b(will|going\s+to)\s+(rank|appear|show up|be cited|get cited|reach|hit|double|triple|increase|boost)\b/i,
  /\b(rank|ranking)\s+(#?1|first|number one|on (the )?(first|top) page)\b/i, /\b(first|top)\s+page\s+of\s+google\b/i,
  /\b(win|secure|get)\s+(the\s+)?featured\s+snippets?\b/i, /\bensures?\s+(higher\s+)?(rankings?|traffic|visibility|citations?)\b/i,
];
const CREDENTIAL = [
  /\baward[-\s]winning\b/i, /(#\s?1|number\s+one)\s+(agency|company|firm|provider|studio)\b/i, /\btop[-\s]rated\b/i,
  /\b(trusted|chosen)\s+by\s+\d/i, /\b\d+\+?\s+(happy\s+)?(clients|customers|projects|years)\b/i, /\bcertified\b/i, /\bISO\s?\d{3,5}\b/i,
];

const UNIT_AFTER = /^\s*(-|–|to|and|or)?\s*\d*\s*(characters?|chars?|words?|days?|weeks?|months?|hours?|minutes?|seconds?|steps?|pixels?|px|items?|questions?|faqs?|headings?|links?|sections?)\b/i;
const REF_TOKEN = /\b([A-Z]-[0-9a-f]{6,32}|[A-Z]\d{1,3})\b/g;

function numbersIn(sentence: string): { value: string; after: string }[] {
  const cleaned = sentence.replace(REF_TOKEN, ' ').replace(/https?:\/\/\S+|\/[\w/.-]+/g, ' ');
  const out: { value: string; after: string }[] = [];
  for (const match of cleaned.matchAll(/(?<![\w.])\d{1,3}(?:,\d{3})+(?:\.\d+)?|(?<![\w.])\d+(?:\.\d+)?/g)) {
    out.push({ value: match[0].replace(/,/g, ''), after: cleaned.slice((match.index ?? 0) + match[0].length) });
  }
  return out;
}

/** Figures that are not in the evidence. Small counts, years and length guidance ("50-60 characters") are allowed. */
export function unsupportedFigures(sentence: string, known: Set<string>): string[] {
  return numbersIn(sentence).filter(({ value, after }) => {
    const number = Number(value);
    if (!Number.isFinite(number)) return false;
    if (Number.isInteger(number) && number <= 12 && !after.startsWith('%')) return false;
    if (Number.isInteger(number) && number >= 1990 && number <= 2100) return false;
    if (UNIT_AFTER.test(after)) return false;
    return !known.has(String(Number(number.toFixed(2))));
  }).map(({ value }) => value);
}

export function claimProblem(sentence: string, known: Set<string>): ClaimProblem | null {
  if (UNAVAILABLE_METRIC.some((pattern) => pattern.test(sentence))) return 'unavailable_metric';
  if (GUARANTEE.some((pattern) => pattern.test(sentence))) return 'guarantee';
  if (CREDENTIAL.some((pattern) => pattern.test(sentence))) return 'invented_credential';
  if (unsupportedFigures(sentence, known).length > 0) return 'unsupported_figure';
  return null;
}

// A sentence ends at . ! or ? followed by whitespace, or at a line break. Dots inside URLs, file names or quotes do not
// end a sentence. The capturing group keeps the separators, so splitting never loses text.
const BOUNDARY = /((?<=[.!?])[ \t]+|[ \t]*\n[ \t]*)/;

/** Removes sentences with problems from explanatory text. Returns the remaining text and the problems found. */
export function scrubSentences(text: string, known: Set<string>, extra?: (sentence: string) => ClaimProblem | null):
  { text: string; problems: ClaimProblem[] } {
  const problems: ClaimProblem[] = [];
  const parts = text.split(BOUNDARY);
  let kept = '';
  for (let index = 0; index < parts.length; index += 2) {
    const sentence = parts[index];
    const separator = parts[index + 1] ?? '';
    const problem = sentence.trim() ? claimProblem(sentence, known) ?? extra?.(sentence) ?? null : null;
    if (problem) problems.push(problem);
    else kept += sentence + separator;
  }
  return { text: kept.replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').trim(), problems };
}

// Cause attribution (performance events). Asimply cannot see Google algorithm updates, competitors, seasonality or user
// behaviour, and a website change recorded near the same time is a lead, not proof. Unhedged sentences that state a
// cause, or name such an external cause, are removed; hypotheses must be worded as hypotheses.
const HEDGE = /\b(may|might|could|possibly|perhaps|whether|if|check|investigate|verify|compare|unclear|not (yet )?(known|confirmed|established|visible)|cannot (be )?(confirmed|determined|seen|known)|no data)\b/i;
const CAUSE = /\b(caused|causing|cause of|due to|because( of)?|as a result of|result(ed|s)? (of|from)|triggered by|attributable to|driven by|led to|leading to|explains?|responsible for)\b/i;
const EXTERNAL = /\b(algorithm|core update|google update|spam update|helpful content|penali[sz]|competitors?|seasonal(ity)?|holiday)\b/i;

export function causeAttribution(sentence: string): ClaimProblem | null {
  if (HEDGE.test(sentence)) return null;
  return CAUSE.test(sentence) || EXTERNAL.test(sentence) ? 'cause_attribution' : null;
}

/** A hypothesis is acceptable only when it is worded as one. */
export function isHedged(sentence: string): boolean {
  return HEDGE.test(sentence);
}
// Recovery advice (M8). Stricter than event explanations: the model may name the official update as a fact (it is in
// the evidence), but never a ranking factor, what an update "targets" or "rewards", a penalty or manual action (except as
// something to check), competitor activity (except that it is not measured), revenue or leads, a recovery timeline, or
// that the site "recovered". Unhedged causal sentences are removed as for events. Heuristic: regular expressions catch
// common phrasings, not every possible one; the deterministic assessment stays the source of truth.
const RANKING_FACTOR = /\b(ranking (factor|signal)s?|algorithm (now )?(rewards?|penali[sz]es|favou?rs|prefers|targets|devalues|demotes)|(core|spam|google) update (targeted|targets|rewards?|rewarded|penali[sz]ed|penali[sz]es|hit|demoted|devalued|favou?red))\b/i;
const PENALTY = /\b(penal(ty|ties|i[sz]ed|i[sz]ing)|manual actions?|demot(ed|ion)|sandbox(ed)?|blacklist(ed)?|de-?indexed by google)\b/i;
const CHECK = /\b(check|verify|confirm|whether|rule out|look for|review)\b/i;
const COMPETITOR = /\b(competitors?|competing (sites|websites|businesses))\b/i;
const NO_DATA = /\b(no|not|cannot|can't|without|isn't|aren't)\b[^.]*\b(data|measured|visible|see|know|available)\b/i;
const REVENUE = /\b(revenue|sales|leads?|conversions?|profit|income|roi|bookings|orders)\b/i;
const TIMELINE = /\b((within|in|after|by)\s+(\d+|a few|several|one|two|three)\s+(days?|weeks?|months?)\b[^.]*\b(recover|return|regain|bounce back|come back)|recover(y|ed)?\s+(by|within|in)\s+\w+|next (core )?update\b[^.]*\brecover)/i;
const RECOVERED = /\b(has|have|is|are|was|were)\s+(now\s+)?(fully\s+)?recovered\b/i;
const SEASON = /\b(seasonal(ity)?|holiday)\b/i;

export function recoveryAttribution(sentence: string): ClaimProblem | null {
  if (RANKING_FACTOR.test(sentence)) return 'cause_attribution';
  if (REVENUE.test(sentence)) return 'unavailable_metric';
  if (TIMELINE.test(sentence) || RECOVERED.test(sentence)) return 'guarantee';
  if (PENALTY.test(sentence) && !CHECK.test(sentence)) return 'cause_attribution';
  if (COMPETITOR.test(sentence) && !NO_DATA.test(sentence)) return 'unavailable_metric';
  if (HEDGE.test(sentence)) return null;
  return CAUSE.test(sentence) || SEASON.test(sentence) ? 'cause_attribution' : null;
}