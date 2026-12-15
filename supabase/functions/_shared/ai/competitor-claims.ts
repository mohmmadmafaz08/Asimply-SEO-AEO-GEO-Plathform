// Claim and copying checks of the Competitive Strategist (M9). Asimply has read a few public pages of each competitor and
// nothing else, so any sentence about how well a competitor does is removed, as are comparisons of quality, prices,
// revenue, leads, market share, and a competitor named as the cause of a change in results. Wording taken from a
// competitor is refused. Heuristic: expressions catch common phrasings, not every possible one.
import { type ClaimProblem, isHedged } from './claims.ts';

const SUCCESS = /\b(outrank\w*|outperform\w*|rank(s|ed|ing|ings)?|traffic|visits|visitors|popular(ity)?|successful|success|leading|leader|dominat\w+|win(s|ning)|beat(s|ing)?|thriving|conversions?|more (customers|clients|users|clicks|impressions))\b/i;
const QUALITY = /\b(better|superior|inferior|stronger|weaker|worse|more (effective|successful|trusted|professional|credible))\b/i;
const PRICE = /\b(charg(e|es|ing)|cheaper|cheap|expensive|undercut\w*|(low|high)(er)? (price|cost|rate)s?|affordab\w+)\b/i;
const BUSINESS = /\b(revenue|market share|profit\w*|sales figures|turnover|valuation|funding|roi|more leads|new leads)\b/i;
const NO_DATA = /\b(no|not|never|cannot|can't|without|isn't|aren't|unknown)\b/i;
const CAUSE = /\b(caused|causing|due to|because of|as a result of|result(ed|s)? (of|from|in)|led to|responsible for|explains?)\b/i;
const RESULTS = /\b(clicks|impressions|traffic|visibility|positions?|rankings?|declin\w+|drop(s|ped)?|fell|loss(es)?|lost)\b/i;
const COMPETITOR = /\b(competitors?|rivals?|competing (sites?|websites?|businesses|agencies|companies))\b/i;

/** The extra sentence check, aware of the competitors' names and domains. */
export function competitorClaim(names: string[]): (sentence: string) => ClaimProblem | null {
  const known = names.filter((name) => name.length >= 3);
  return (sentence) => {
    const lower = sentence.toLowerCase();
    const about = COMPETITOR.test(sentence) || known.some((name) => lower.includes(name));
    const denied = NO_DATA.test(sentence);
    if (BUSINESS.test(sentence) && !denied) return 'unavailable_metric';
    if (!about) return null;
    if (CAUSE.test(sentence) && RESULTS.test(sentence) && !isHedged(sentence)) return 'cause_attribution';
    if (denied) return null;
    return SUCCESS.test(sentence) || QUALITY.test(sentence) || PRICE.test(sentence) ? 'competitor_claim' : null;
  };
}

const words = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}\s]+/gu, ' ').split(/\s+/).filter(Boolean);
/** This many consecutive words in common with a competitor's page counts as copying. */
export const COPY_RUN = 8;
/** A whole slogan or headline of at least this many words counts as copying too. */
const SLOGAN_MIN = 4;

/** Returns a test for wording taken from the competitors' pages. `own` is text of the project's own website, which may be repeated. */
export function copyCheck(texts: string[], slogans: string[], own: string[]): (text: string) => boolean {
  const runs = new Set<string>();
  const eachRun = (text: string, visit: (run: string) => void) => {
    const list = words(text);
    for (let index = 0; index + COPY_RUN <= list.length; index += 1) visit(list.slice(index, index + COPY_RUN).join(' '));
  };
  for (const text of texts) eachRun(text, (run) => runs.add(run));
  for (const text of own) eachRun(text, (run) => runs.delete(run));
  const ownText = own.map((text) => ` ${words(text).join(' ')} `);
  const phrases = slogans.map((text) => words(text)).filter((list) => list.length >= SLOGAN_MIN).map((list) => ` ${list.join(' ')} `)
    .filter((phrase) => !ownText.some((text) => text.includes(phrase)));
  return (text) => {
    const normalized = ` ${words(text).join(' ')} `;
    if (phrases.some((phrase) => normalized.includes(phrase))) return true;
    let copied = false;
    eachRun(text, (run) => { copied = copied || runs.has(run); });
    return copied;
  };
}
