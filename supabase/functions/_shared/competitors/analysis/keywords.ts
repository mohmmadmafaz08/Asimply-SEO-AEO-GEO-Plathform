// Keyword ideas from what competitors write in titles and headings, matched to the project's own business context.
// They are inferred: Asimply does not know what any competitor ranks for, or how often a phrase is searched. A phrase is
// marked as measured only when the project's own Search Console data already contains it.
import { classifyIntent, type Intent } from '../../seo/insights/intent.ts';
import { normalizeText } from '../../seo/insights/text.ts';
import type { AnalysisInputs, QuestionTopic, Quote, Site, Topic, TopicState } from './types.ts';
import { allStems, hasAll, topicStems } from './words.ts';

export type CompetitiveKeyword = {
  phrase: string; cluster: string; intent: Intent; kind: 'service' | 'service_location' | 'question' | 'topic';
  /** Where the words come from. */
  basis: ('competitor_page' | 'business_context')[];
  evidence: Quote[];
  coverage: TopicState; target_page: string | null;
  in_search_console: boolean; saved: boolean;
};

const MAX_KEYWORDS = 40;
const MAX_PHRASE = 80;

export function buildKeywords(topics: Topic[], questions: QuestionTopic[], own: Site, competitors: Site[], inputs: AnalysisInputs): CompetitiveKeyword[] {
  const business = inputs.business;
  if (!business) return [];
  const queries = new Set(inputs.queries.map(normalizeText));
  const saved = new Set(inputs.savedKeywords.map(normalizeText));
  const context = { brandTerms: [...own.brands, ...competitors.flatMap((site) => site.brands)], offeringTerms: business.productsServices, locations: business.targetLocations };
  const out = new Map<string, CompetitiveKeyword>();
  const add = (phrase: string, entry: Omit<CompetitiveKeyword, 'phrase' | 'intent' | 'in_search_console' | 'saved'>) => {
    const text = normalizeText(phrase);
    if (text.length < 3 || text.length > MAX_PHRASE || out.has(text) || out.size >= MAX_KEYWORDS) return;
    out.set(text, { phrase: text, ...entry, intent: classifyIntent(text, context).intent, in_search_console: queries.has(text), saved: saved.has(text) });
  };
  const clusterOf = (stems: string[]) => business.productsServices.find((name) => hasAll(new Set(stems), topicStems(name)))
    ?? business.productsServices.find((name) => topicStems(name).some((stem) => stems.includes(stem))) ?? null;

  for (const topic of topics.filter((item) => item.kind !== 'other')) {
    const evidence = topic.competitors.flatMap((cell) => (cell.state === 'dedicated' || cell.state === 'mentioned' ? cell.quotes.slice(0, 1) : []));
    if (evidence.length === 0) continue;
    const cluster = topic.kind === 'offering' ? topic.label : clusterOf(topicStems(topic.label)) ?? topic.label;
    const shared = { cluster, coverage: topic.own.state, target_page: topic.own.quotes[0]?.url ?? null };
    add(topic.label, { ...shared, kind: topic.kind === 'offering' ? 'service' : 'topic', basis: topic.kind === 'offering' ? ['business_context', 'competitor_page'] : ['competitor_page'], evidence });
    if (topic.kind !== 'offering') continue;
    for (const location of business.targetLocations.slice(0, 3)) {
      // Only where a competitor names the service and the location on the same page.
      const place = normalizeText(location);
      const local = competitors.flatMap((site) => site.pages.flatMap((page) => {
        const text = [page.h1, page.title, page.description].filter(Boolean).join(' · ');
        return ` ${normalizeText(text)} `.includes(` ${place} `) && hasAll(allStems(text), topicStems(topic.label))
          ? [{ competitor_id: site.id, domain: site.domain, text: (page.title ?? page.h1 ?? text).slice(0, 220), where: 'Page title or heading', url: page.url }] : [];
      })).slice(0, 2);
      if (local.length > 0) add(`${topic.label} in ${location}`, { ...shared, kind: 'service_location', basis: ['business_context', 'competitor_page'], evidence: local });
    }
  }
  for (const question of questions.filter((item) => item.offering !== null).slice(0, 12)) {
    add(question.question, { kind: 'question', cluster: question.offering ?? '', basis: ['competitor_page'], evidence: question.asked_by.slice(0, 2),
      coverage: question.own === 'answered' ? 'mentioned' : question.own, target_page: null });
  }
  return [...out.values()];
}
