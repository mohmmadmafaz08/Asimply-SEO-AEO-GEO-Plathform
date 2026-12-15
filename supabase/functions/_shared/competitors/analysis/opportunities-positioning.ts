// Opportunities about what a website says it is and where, and what only the project's own site shows.
import { normalizeText } from '../../seo/insights/text.ts';
import { homepage, SAMPLE_LIMIT, type RuleContext } from './opportunity-context.ts';
import { quote } from './topics.ts';
import type { Opportunity, Quote, Site, SitePage } from './types.ts';
import { allStems, hasAll, slug, topicStems } from './words.ts';

const MAX_STRENGTHS = 3;
const intro = (page: SitePage) => [page.title, page.h1, page.description, page.lead].filter((text): text is string => Boolean(text));

/** The introduction line of a homepage that names one of the offerings. */
function namesOffer(site: Site, offerings: string[]): Quote | null {
  const home = homepage(site);
  const text = home ? intro(home).find((line) => offerings.some((name) => hasAll(allStems(line), topicStems(name)))) : undefined;
  return home && text ? quote(site, home, text, 'Homepage introduction') : null;
}

function unclearOffer({ own, competitors, offerings }: RuleContext): Opportunity[] {
  const home = homepage(own);
  if (!home || offerings.length === 0 || intro(home).length === 0 || namesOffer(own, offerings)) return [];
  const evidence = competitors.flatMap((site) => namesOffer(site, offerings) ?? []);
  if (evidence.length === 0) return [];
  return [{ key: 'positioning:offer', type: 'unclear_positioning', group: 'positioning', basis: 'improvement', title: 'Say what you offer at the top of your homepage',
    opportunity: 'The title, main heading, description and introduction of your homepage name none of the offerings in your business context. At least one competitor names the service directly.',
    topic: null, evidence, own_evidence: intro(home).slice(0, 3).map((text) => quote(own, home, text, 'Homepage introduction')), project_page: home.url, page_key: home.pageKey,
    relevance: 'high', relevance_reason: 'The homepage is usually the first page a new visitor or search engine reads.',
    action: `Name your main offering (for example ${offerings.slice(0, 2).join(' or ')}) in the homepage title and main heading, and say who it is for.`,
    priority: 'high', priority_rationale: 'It affects your most important page and is quick to change.', effort: 'low',
    verification: 'Run the analysis again: the homepage introduction should name an offering.',
    limitations: 'Read from the source HTML. Text that your homepage adds with JavaScript is not seen.', action_types: home.pageKey ? ['set_seo_title', 'set_meta_description'] : [] }];
}

const namedOn = (page: SitePage, place: string) => [...intro(page), ...page.headings, ...page.places].find((text) => ` ${normalizeText(text)} `.includes(` ${place} `));

function locationGaps({ own, competitors, coverage, locations }: RuleContext): Opportunity[] {
  if (coverage.level === 'none') return [];
  const complete = coverage.level === 'complete';
  return locations.slice(0, 5).flatMap((location): Opportunity[] => {
    const place = normalizeText(location);
    if (place.length < 2 || own.pages.some((page) => namedOn(page, place))) return [];
    const evidence = competitors.flatMap((site) => {
      const page = site.pages.find((item) => namedOn(item, place));
      return page ? [quote(site, page, namedOn(page, place) ?? '', 'Names the location')] : [];
    });
    if (evidence.length === 0) return [];
    return [{ key: `location:${slug(location)}`, type: 'location_coverage', group: 'positioning', basis: complete ? 'observed_gap' : 'uncertain_gap', title: `State that you serve ${location}`,
      opportunity: `${evidence.length === 1 ? 'A competitor names' : `${evidence.length} competitors name`} ${location}, one of your target locations. It was not found in the titles, headings or introductions of your inspected pages.`,
      topic: location, evidence, own_evidence: [], project_page: homepage(own)?.url ?? null, page_key: null, relevance: 'high', relevance_reason: 'You listed it as a target location in the business context.',
      action: `If you serve ${location}, say so where it is true: your homepage, contact page or the matching service page. Do not create pages that only swap the place name.`,
      priority: complete ? 'medium' : 'low', priority_rationale: complete ? 'A target location is missing from your inspected pages, and a small edit can state it.' : 'Lowered one level because not all of your pages were seen.',
      effort: 'low', verification: 'Run the analysis again: the location should be found on your website.', limitations: SAMPLE_LIMIT, action_types: [] }];
  });
}

function strengths({ topics }: RuleContext): Opportunity[] {
  const alone = topics.filter((topic) => topic.kind === 'offering' && topic.own.state === 'dedicated' && topic.competitors.length > 0
    && topic.competitors.every((cell) => cell.state === 'not_found'));
  return alone.slice(0, MAX_STRENGTHS).map((topic): Opportunity => ({ key: `differentiate:${topic.key}`, type: 'differentiation', group: 'differentiation', basis: 'strength',
    title: `Make more of ${topic.label}`, opportunity: `You have a page about ${topic.label}. It was not seen on the inspected pages of any relevant competitor.`, topic: topic.label, evidence: [],
    own_evidence: topic.own.quotes, project_page: topic.own.quotes[0]?.url ?? null, page_key: null, relevance: 'high', relevance_reason: topic.relevance,
    action: 'If this is something you do especially well, show it: mention it in your homepage introduction and add a concrete example of your work to its page.',
    priority: 'medium', priority_rationale: 'Builds on a page that you already have.', effort: 'medium', verification: 'Check that the homepage names the offering and links to its page.',
    limitations: 'Competitors may offer this on pages outside the sample, so this is a lead to check and not proof that you are the only one.', action_types: [] }));
}

export const positioningRules = (context: RuleContext): Opportunity[] => [...unclearOffer(context), ...locationGaps(context), ...strengths(context)];
