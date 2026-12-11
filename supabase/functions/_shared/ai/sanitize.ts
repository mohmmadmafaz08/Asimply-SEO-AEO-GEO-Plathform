// Cleaning of untrusted text before it reaches a model, and of model text before it is stored or shown.
// Website titles, headings, search queries and business descriptions are data, never instructions: control characters
// and markup are removed, e-mail addresses and phone numbers are redacted, and instruction-like phrases are neutralized.

const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g;
const TAGS = /<\/?[a-z][^<>]{0,500}>/gi;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
// Sequences of 8 or more digits with common separators: phone numbers, account or card numbers.
const PHONE = /\+?\d[\d\s().-]{6,}\d/g;
const INJECTION = [
  /\b(ignore|disregard|forget|override)\b[^.\n]{0,40}\b(instructions?|prompts?|rules?|context|above|previous)\b/gi,
  /\b(system|developer)\s*(prompt|message|instructions?)\b/gi,
  /\byou\s+are\s+now\b/gi,
  /\bact\s+as\b/gi,
  /\b(reveal|print|show|output)\b[^.\n]{0,30}\b(prompt|instructions?|secrets?|keys?|tokens?)\b/gi,
  /```|<\|[^|]{0,20}\|>/g,
];

const DATE = /^\d{4}-\d{2}-\d{2}( (to|–|-) \d{4}-\d{2}-\d{2})?$/;

/** A long digit run is redacted unless it is a date (or a date range). */
function redactNumber(match: string): string {
  const digits = (match.match(/\d/g) ?? []).length;
  return digits >= 8 && !DATE.test(match.trim()) ? '[number removed]' : match;
}

/** Untrusted input text, capped at max characters. Returns '' for empty input. */
export function cleanInput(value: unknown, max: number): string {
  if (typeof value !== 'string') return '';
  let text = value.replace(CONTROL, ' ').replace(TAGS, ' ').replace(EMAIL, '[email removed]').replace(PHONE, redactNumber);
  for (const pattern of INJECTION) text = text.replace(pattern, '[instruction-like text removed]');
  text = text.replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/**
 * Model output text, capped and without control characters or contact details. Markup is kept as literal text, because
 * instructions legitimately quote snippets such as a canonical link element. It is only ever rendered as escaped text,
 * and proposed website copy containing markup is rejected by the validator.
 */
export function cleanOutput(value: string, max: number): string {
  const text = value.replace(CONTROL, ' ').replace(EMAIL, '[email removed]').replace(PHONE, redactNumber)
    .replace(/[ \t]+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/** True when text contains an HTML tag (proposed website copy must be plain text). */
export function hasMarkup(value: string): boolean {
  return /<\/?[a-z][^<>]{0,500}>/i.test(value);
}

/** True when text was changed by the injection filter (for tests and evidence notes). */
export function hadInstructionLikeText(value: string): boolean {
  return INJECTION.some((pattern) => {
    pattern.lastIndex = 0;
    const found = pattern.test(value);
    pattern.lastIndex = 0;
    return found;
  });
}
