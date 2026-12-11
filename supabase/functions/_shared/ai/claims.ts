// Claim checks on model text. A valid evidence reference does not prove a sentence true, so sentences that state
// metrics Asimply does not have (search volume, keyword difficulty), promise outcomes, invent business credentials or
// use figures that appear nowhere in the evidence are removed; proposed website copy that does so is rejected outright.

export type ClaimProblem = 'unavailable_metric' | 'guarantee' | 'unsupported_figure' | 'invented_credential' | 'markup';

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
export function scrubSentences(text: string, known: Set<string>): { text: string; problems: ClaimProblem[] } {
  const problems: ClaimProblem[] = [];
  const parts = text.split(BOUNDARY);
  let kept = '';
  for (let index = 0; index < parts.length; index += 2) {
    const sentence = parts[index];
    const separator = parts[index + 1] ?? '';
    const problem = sentence.trim() ? claimProblem(sentence, known) : null;
    if (problem) problems.push(problem);
    else kept += sentence + separator;
  }
  return { text: kept.replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').trim(), problems };
}
