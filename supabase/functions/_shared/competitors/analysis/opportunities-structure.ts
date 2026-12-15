// Opportunities about page types, page depth, structured data and internal links.
import type { PageKind } from '../page-kind.ts';
import { basisFor, lower, SAMPLE_LIMIT, samplePages, type RuleContext } from './opportunity-context.ts';
import { quote } from './topics.ts';
import type { Level, Opportunity, Quote, Site, SitePage } from './types.ts';
import { allStems } from './words.ts';

type Decision = { kind: PageKind; title: string; names: string; action: string; weight: Level; effort: Level };
const DECISIONS: Decision[] = [
  { kind: 'pricing', title: 'Explain your pricing', names: 'a pricing page', weight: 'medium', effort: 'medium', action: 'Explain how you price: fixed prices, starting points or what changes the cost. State only figures that you stand behind.' },
  { kind: 'process', title: 'Explain how you work', names: 'a page about their process', weight: 'medium', effort: 'medium', action: 'Describe the steps from first contact to delivery, what you need from the customer, and what they receive at each step.' },
  { kind: 'case_study', title: 'Show examples of your work', names: 'case studies or a portfolio', weight: 'high', effort: 'high', action: 'Publish one or two real projects with the problem, what you did and a result that you can prove. Ask the customer for permission.' },
  { kind: 'comparison', title: 'Help customers compare their options', names: 'a comparison page', weight: 'low', effort: 'medium', action: 'Compare the options that your customers weigh up, including when yours is not the right choice. Keep statements about others factual.' },
  { kind: 'faq', title: 'Collect answers to common questions', names: 'an FAQ page', weight: 'low', effort: 'low', action: 'Answer the questions customers ask you most, on the page where each question comes up or on one page.' },
];

const MAX_EVIDENCE = 6;
const pageQuote = (site: Site, page: SitePage): Quote => quote(site, page, page.h1 ?? page.title ?? page.url, 'Page');

function pageTypes(context: RuleContext): Opportunity[] {
  if (context.coverage.level === 'none') return [];
  const basis = basisFor(context.coverage);
  const evidenceFor = (kind: PageKind) => context.competitors.flatMap((site) => site.pages.filter((page) => page.kind === kind).slice(0, 2).map((page) => pageQuote(site, page)));
  const missing = (kind: PageKind) => !context.own.pages.some((page) => page.kind === kind);
  const out = DECISIONS.filter((rule) => missing(rule.kind)).flatMap((rule): Opportunity[] => {
    const evidence = evidenceFor(rule.kind);
    const rivals = new Set(evidence.map((item) => item.competitor_id)).size;
    if (rivals === 0) return [];
    return [{ key: `decision:${rule.kind}`, type: 'decision_support', group: 'content', basis, title: rule.title, topic: null,
      opportunity: `${rivals === 1 ? 'One inspected competitor has' : `${rivals} inspected competitors have`} ${rule.names}. None was recognised on your inspected pages.`, evidence: evidence.slice(0, MAX_EVIDENCE), own_evidence: [],
      project_page: null, page_key: null, relevance: 'medium', relevance_reason: 'Supports a customer who is deciding, whatever the service.', action: rule.action,
      priority: lower(rule.weight, rivals < 2 || basis === 'uncertain_gap'), priority_rationale: `Seen at ${rivals} of ${context.competitors.length} relevant competitor${context.competitors.length === 1 ? '' : 's'}.`, effort: rule.effort,
      verification: 'Run the analysis again: the page type should be recognised on your website.', limitations: `${SAMPLE_LIMIT} Page types are recognised from addresses and headings, so a differently named page can be missed.`, action_types: [] }];
  });
  const industries = evidenceFor('industry');
  if (!missing('industry') || industries.length === 0) return out;
  const audience = allStems(context.audience);
  const match = industries.some((item) => [...allStems(item.text)].some((stem) => audience.has(stem)));
  return [...out, { key: 'industry:pages', type: 'industry_content', group: 'content', basis, title: 'Speak to the industries you serve', topic: null,
    opportunity: 'Competitors have pages for specific industries. None was recognised on your inspected pages.', evidence: industries.slice(0, MAX_EVIDENCE), own_evidence: [], project_page: null, page_key: null,
    relevance: match ? 'medium' : 'low', relevance_reason: match ? 'At least one of these industries shares a word with your target audience or industry.' : 'None of these industries matches your stated target audience, so their topics may not suit you.',
    action: 'If you have real experience in an industry, describe its problems and what you did for it. Choose the industry from your customers, not from a competitor.',
    priority: match && basis === 'observed_gap' ? 'medium' : 'low', priority_rationale: match ? 'Related to your stated audience.' : 'No match with your stated audience.', effort: 'high',
    verification: 'Run the analysis again: an industry page should be recognised on your website.', limitations: SAMPLE_LIMIT, action_types: [] }];
}

const BUSINESS_TYPES = ['Organization', 'LocalBusiness', 'ProfessionalService'];
/** Types that describe a business, its offer or its pages. Others are too specific to suggest. */
const USEFUL_TYPES = [...BUSINESS_TYPES, 'Service', 'Product', 'BreadcrumbList', 'WebSite'];

function structuredData(context: RuleContext): Opportunity[] {
  const own = samplePages(context.own);
  if (own.length === 0) return [];
  const ownTypes = new Set(own.flatMap((page) => page.types));
  const describesBusiness = BUSINESS_TYPES.some((type) => ownTypes.has(type));
  const found = USEFUL_TYPES.filter((type) => !ownTypes.has(type) && !(describesBusiness && BUSINESS_TYPES.includes(type))).flatMap((type) => {
    const evidence = context.competitors.flatMap((site) => {
      const page = site.pages.find((item) => item.types.includes(type));
      return page ? [quote(site, page, `Declares ${type}`, 'Structured data')] : [];
    });
    return evidence.length > 0 ? [{ type, evidence: evidence.slice(0, 2) }] : [];
  });
  if (found.length === 0) return [];
  const none = ownTypes.size === 0;
  return [{ key: 'structured_data:types', type: 'structured_data', group: 'technical', basis: 'improvement', title: 'Describe your business in structured data', topic: null,
    opportunity: `Inspected competitor pages declare ${found.map((item) => item.type).join(', ')}. ${none ? 'No structured data was found in your sample.' : 'These types were not found in your sample.'}`,
    evidence: found.flatMap((item) => item.evidence).slice(0, MAX_EVIDENCE), own_evidence: [], project_page: own[0].url, page_key: null, relevance: 'medium',
    relevance_reason: 'These types state facts about a business and its pages in a form that machines can read.',
    action: 'Add only the types that match what is visible on the page, using your real business details. Test the result with a structured data validator.', priority: none ? 'medium' : 'low',
    priority_rationale: none ? 'Your sample has none at all.' : 'Your website already has some structured data.', effort: 'medium', verification: 'Run the analysis again: the types should be listed for your website.',
    limitations: 'Read from the source HTML of a small sample on both sides. Structured data does not guarantee rankings, rich results or AI citations.', action_types: [] }];
}

const MIN_RIVAL_WORDS = 300;
const MIN_EXTRA_POINTS = 3;
const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor((values.length - 1) / 2)];

/** An offering page with under half the words of comparable pages that also cover points its headings do not name. */
function depth(context: RuleContext): Opportunity[] {
  return context.topics.filter((topic) => topic.kind === 'offering' && topic.own.state === 'dedicated').flatMap((topic): Opportunity[] => {
    const own = context.own.pages.find((page) => page.source === 'sample' && page.url === topic.own.quotes[0]?.url);
    if (!own || own.words === null) return [];
    const rivals = topic.competitors.filter((cell) => cell.state === 'dedicated').flatMap((cell) => {
      const site = context.competitors.find((item) => item.id === cell.id);
      const page = site?.pages.find((item) => item.url === cell.quotes[0]?.url);
      return site && page && page.words !== null ? [{ site, page, words: page.words }] : [];
    });
    if (rivals.length === 0) return [];
    const typical = median(rivals.map((item) => item.words));
    const covered = allStems(...own.headings);
    const extra = rivals.flatMap(({ site, page }) => page.headings.filter((text) => [...allStems(text)].some((stem) => !covered.has(stem))).slice(0, 3).map((text) => quote(site, page, text, 'Heading')));
    if (typical < MIN_RIVAL_WORDS || own.words >= typical / 2 || extra.length < MIN_EXTRA_POINTS) return [];
    return [{ key: `expand:${topic.key}`, type: 'content_expansion', group: 'content', basis: 'improvement', title: `Cover ${topic.label} in more depth`, topic: topic.label,
      opportunity: `Your page about ${topic.label} has about ${own.words} words in its source HTML. Comparable competitor pages also cover the points listed as evidence.`, evidence: extra.slice(0, MAX_EVIDENCE), own_evidence: topic.own.quotes.slice(0, 1),
      project_page: own.url, page_key: null, relevance: 'high', relevance_reason: topic.relevance, action: 'Read the listed points and add the ones a customer of yours would need. Length is not the goal: leave out what does not help.',
      priority: 'medium', priority_rationale: 'An existing page about one of your offerings covers noticeably fewer points.', effort: 'medium', verification: 'Run the analysis again: the page should have headings for the points that you chose to add.',
      limitations: 'A longer page is not a better page. Word counts come from source HTML and miss text added by JavaScript.', action_types: [] }];
  });
}

function links(context: RuleContext): Opportunity[] {
  const pages = context.own.snapshot?.pages ?? [];
  const linked = new Set(pages.flatMap((page) => page.links_to_sample));
  const alone = pages.filter((page, index) => page.outcome === 'ok' && page.kind === 'service' && !linked.has(index));
  if (alone.length === 0) return [];
  const evidence = context.competitors.flatMap((site): Quote[] => {
    const all = site.snapshot?.pages ?? [];
    const home = all.find((page) => page.role === 'homepage' && page.outcome === 'ok');
    const count = home?.links_to_sample.filter((index) => all[index]?.kind === 'service').length ?? 0;
    return home && count > 0 ? [{ competitor_id: site.id, domain: site.domain, text: `Homepage links to ${count} inspected service page${count === 1 ? '' : 's'}`, where: 'Links', url: home.url_display }] : [];
  });
  if (evidence.length === 0) return [];
  return [{ key: 'internal_links:services', type: 'internal_linking', group: 'technical', basis: 'improvement', title: 'Link to your service pages from your main pages', topic: null,
    opportunity: `${alone.length} of your inspected service pages ${alone.length === 1 ? 'is' : 'are'} not linked from any other inspected page of yours.`, evidence,
    own_evidence: alone.slice(0, 4).map((page) => ({ competitor_id: null, domain: context.own.domain, text: page.h1 ?? page.title ?? page.url_display, where: 'Not linked in the sample', url: page.url_display })),
    project_page: alone[0].url_display, page_key: null, relevance: 'high', relevance_reason: 'They are your own service pages.', action: 'Link to them from your homepage, navigation or a services overview, with link text that names the service.',
    priority: 'medium', priority_rationale: 'Links help visitors and search engines find the page, and adding them is quick.', effort: 'low', verification: 'Run the analysis again: the pages should be linked within the sample.',
    limitations: 'Only links in the source HTML between inspected pages are checked. Another page, or a menu built with JavaScript, may already link to them.', action_types: [] }];
}

export const structureRules = (context: RuleContext): Opportunity[] => [...pageTypes(context), ...structuredData(context), ...depth(context), ...links(context)];
