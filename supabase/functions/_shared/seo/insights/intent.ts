// Transparent, deterministic search intent inference (intent-v1). The classification lists the signals that produced
// it; there is no confidence percentage. Ambiguous wording stays "mixed" (several intents signalled) or "unknown"
// (none). This is our inference, never provider data, and is stored and labelled as such.
//
// Rules:
//   * each wording modifier signals one intent (lists below); a brand term signals navigational;
//   * a question word at the start signals informational;
//   * "near me" or a target location next to an offering signals transactional (local);
//   * a landing-page path is used only when the wording signals nothing, and only as a weak hint;
//   * one intent signalled → that intent; several → mixed; none → unknown.
import { normalizeText, stemSet, tokens } from './text.ts';

export const CLASSIFIER_VERSION = 'intent-v1';

export type Intent = 'informational' | 'navigational' | 'commercial' | 'transactional' | 'mixed' | 'unknown';
export type IntentSignal = { kind: 'modifier' | 'question' | 'brand' | 'offering' | 'local' | 'landing_page'; value: string; suggests?: Intent };
export type IntentResult = { intent: Intent; signals: IntentSignal[] };

export type IntentContext = {
  brandTerms: string[];
  offeringTerms: string[];
  locations: string[];
};

const MODIFIERS: Record<'informational' | 'commercial' | 'transactional' | 'navigational', string[]> = {
  informational: ['guide', 'tutorial', 'tips', 'ideas', 'examples', 'example', 'meaning', 'definition', 'define', 'explained',
    'checklist', 'learn', 'history', 'benefits', 'steps', 'faq'],
  commercial: ['best', 'top', 'review', 'reviews', 'vs', 'versus', 'compare', 'comparison', 'alternative', 'alternatives', 'rated',
    'recommended', 'pros and cons'],
  transactional: ['buy', 'price', 'prices', 'pricing', 'cost', 'costs', 'cheap', 'discount', 'coupon', 'deal', 'deals', 'order',
    'purchase', 'hire', 'book', 'booking', 'quote', 'subscribe', 'trial', 'download', 'for sale', 'shop', 'rent', 'near me'],
  navigational: ['login', 'log in', 'sign in', 'signin', 'account', 'contact', 'customer service', 'careers', 'address', 'phone number'],
};
const QUESTION_WORDS = new Set(['how', 'what', 'why', 'when', 'where', 'who', 'which', 'is', 'are', 'can', 'does', 'do', 'should']);
const PAGE_HINTS: { pattern: RegExp; suggests: Intent; value: string }[] = [
  { pattern: /\/(blog|news|guides?|articles?|learn|resources|faq)(\/|$)/, suggests: 'informational', value: 'informational page path' },
  { pattern: /\/(pricing|prices|checkout|cart|shop|store|buy|order|book|booking)(\/|$)/, suggests: 'transactional', value: 'transactional page path' },
  { pattern: /\/(compare|comparison|reviews?|alternatives?|vs)(\/|$)/, suggests: 'commercial', value: 'comparison page path' },
  { pattern: /\/(products?|services?|solutions?)(\/|$)/, suggests: 'commercial', value: 'offering page path' },
];

/** What a page path suggests about the intent it serves, if anything (a weak, path-only hint). */
export function pageIntentHint(path: string): { suggests: Intent; value: string } | null {
  const lower = path.toLowerCase();
  const hint = PAGE_HINTS.find((item) => item.pattern.test(lower));
  return hint ? { suggests: hint.suggests, value: hint.value } : null;
}

function hasPhrase(normalized: string, phrase: string): boolean {
  return ` ${normalized} `.includes(` ${phrase} `);
}

export function classifyIntent(keyword: string, context: IntentContext, landingPath?: string | null): IntentResult {
  const normalized = normalizeText(keyword);
  const words = tokens(keyword);
  const signals: IntentSignal[] = [];
  if (words.length === 0) return { intent: 'unknown', signals };

  for (const [intent, phrases] of Object.entries(MODIFIERS) as [keyof typeof MODIFIERS, string[]][]) {
    for (const phrase of phrases) if (hasPhrase(normalized, phrase)) signals.push({ kind: 'modifier', value: phrase, suggests: intent });
  }
  if (QUESTION_WORDS.has(words[0])) signals.push({ kind: 'question', value: words[0], suggests: 'informational' });
  for (const brand of context.brandTerms) {
    const term = normalizeText(brand);
    if (term.length >= 3 && hasPhrase(normalized, term)) signals.push({ kind: 'brand', value: term, suggests: 'navigational' });
  }
  const queryStems = stemSet(keyword);
  const offering = context.offeringTerms.find((term) => {
    const wanted = [...stemSet(term)];
    return wanted.length > 0 && wanted.every((item) => queryStems.has(item));
  });
  if (offering) signals.push({ kind: 'offering', value: normalizeText(offering) });
  const location = context.locations.map(normalizeText).find((place) => place.length >= 3 && hasPhrase(normalized, place));
  if (location && offering) signals.push({ kind: 'local', value: location, suggests: 'transactional' });

  let suggested = new Set(signals.map((signal) => signal.suggests).filter((value): value is Intent => Boolean(value)));
  if (suggested.size === 0 && landingPath) {
    const hint = pageIntentHint(landingPath);
    if (hint) {
      signals.push({ kind: 'landing_page', value: hint.value, suggests: hint.suggests });
      suggested = new Set([hint.suggests]);
    }
  }
  const intent: Intent = suggested.size === 0 ? 'unknown' : suggested.size === 1 ? [...suggested][0] : 'mixed';
  return { intent, signals: signals.slice(0, 20) };
}
