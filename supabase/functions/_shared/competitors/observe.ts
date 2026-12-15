import { parseDocument, textOf } from '../crawl/html/document.ts';
import type { HtmlObservation } from '../crawl/html/extract.ts';
import { extractStructuredData, type JsonLdItem } from '../crawl/html/structured-data.ts';
import { normalizeUrl } from '../crawl/url-normalize.ts';
import { type CompetitorPage, SNAPSHOT_LIMITS, type TRUST_KINDS, TYPE_NAME } from './snapshot.ts';

// The bounded part of an HTML observation a competitor snapshot keeps: head text, the heading outline outside navigation
// and footer, the first paragraph after the main heading, structured-data type names, questions and what the page
// declares about itself. No other body text is kept.

export type PageContent = Pick<CompetitorPage,
  'title' | 'description' | 'h1' | 'headings' | 'headings_total' | 'structured_data_types' | 'questions' | 'questions_total'
  | 'business' | 'word_count' | 'h1_count' | 'lang' | 'lead' | 'canonical' | 'robots_directives' | 'places' | 'trust' | 'paragraphs' | 'lists'
  | 'internal_links'>;

const NAME_KINDS = new Set(['site_name', 'organization_name', 'brand_name']);

function cap(value: string | null | undefined, limit: number): string | null {
  const collapsed = value?.replace(/\s+/g, ' ').trim();
  if (!collapsed) return null;
  return collapsed.length > limit ? `${collapsed.slice(0, limit - 1)}…` : collapsed;
}

function names(observation: HtmlObservation): string[] {
  const seen = new Set<string>();
  const kept: string[] = [];
  for (const entity of observation.entities) {
    const name = NAME_KINDS.has(entity.kind) ? cap(entity.value, SNAPSHOT_LIMITS.name) : null;
    if (!name || seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    if (kept.length < SNAPSHOT_LIMITS.names) kept.push(name);
  }
  return kept;
}

const TRUST: [typeof TRUST_KINDS[number], RegExp][] = [
  ['testimonials', /\b(testimonials?|reviews?|(clients?|customers?) (say|love|stories)|loved by)\b/i],
  ['case_studies', /\b(case stud(y|ies)|success stor(y|ies)|our (recent )?work|portfolio)\b/i],
  ['certifications', /\b(certified|certifications?|accredit(ed|ations?)|licensed|iso \d{3,5})\b/i],
  ['awards', /\b(awards?|award[- ]winning|recogni[sz]ed by)\b/i],
  ['guarantee', /\b(guarantees?|guaranteed|warranty|money[- ]back)\b/i],
  ['experience', /\b\d+\+? years?\b|\byears of experience\b|\bsince (19|20)\d\d\b/i],
  ['clients', /\b(trusted by|our (clients|customers)|\d[\d,]*\+? (\w+ )?(clients|customers|projects))\b/i],
  ['partners', /\b(our partners|official partner|partnered with)\b/i],
];

function trust(headings: { text: string }[]): PageContent['trust'] {
  const found: PageContent['trust'] = [];
  for (const [kind, pattern] of TRUST) {
    const heading = headings.find((item) => pattern.test(item.text));
    if (heading && found.length < SNAPSHOT_LIMITS.trust) found.push({ kind, text: heading.text });
  }
  return found;
}

const PLACE_KEYS = ['addressLocality', 'addressRegion', 'addressCountry', 'areaServed'] as const;
const asList = (value: unknown): unknown[] => (Array.isArray(value) ? value : value === undefined || value === null ? [] : [value]);

/** Place names in JSON-LD addresses and service areas: what the business declares, read at most four levels deep. */
function declaredPlaces(items: JsonLdItem[]): string[] {
  const places = new Map<string, string>();
  const add = (value: unknown) => {
    const name = cap(typeof value === 'string' ? value : value && typeof value === 'object' ? String((value as JsonLdItem).name ?? '') : null,
      SNAPSHOT_LIMITS.place);
    if (name && !/^https?:/i.test(name) && places.size < SNAPSHOT_LIMITS.places) places.set(name.toLowerCase(), places.get(name.toLowerCase()) ?? name);
  };
  const walk = (value: unknown, depth: number) => {
    if (depth > 4 || !value || typeof value !== 'object') return;
    const item = value as JsonLdItem;
    for (const key of PLACE_KEYS) asList(item[key]).slice(0, 10).forEach(add);
    for (const key of ['address', 'location', 'areaServed', 'provider', 'department']) asList(item[key]).slice(0, 10).forEach((child) => walk(child, depth + 1));
  };
  items.slice(0, 50).forEach((item) => walk(item, 0));
  return [...places.values()];
}

const MIN_LEAD = 40;

/** A second, bounded parse of the same markup for the two things the shared extractor does not return. */
function documentFacts(html: string, documentUrl: string): { lead: string | null; places: string[] } {
  const document = parseDocument(html, documentUrl);
  if ('error' in document) return { lead: null, places: [] };
  let afterHeading = !document.elements.some(({ element }) => element.tagName === 'h1');
  let lead: string | null = null;
  for (const { element, landmark } of document.elements) {
    if (element.tagName === 'h1') afterHeading = true;
    if (!afterHeading || element.tagName !== 'p' || landmark === 'nav' || landmark === 'footer') continue;
    const text = textOf(element, 2000);
    if (text.length < MIN_LEAD) continue;
    lead = cap(text, SNAPSHOT_LIMITS.lead);
    break;
  }
  return { lead, places: declaredPlaces(extractStructuredData(document, 'source').jsonLd) };
}

function canonicalOf(observation: HtmlObservation, url: string): PageContent['canonical'] {
  const declared = observation.head.canonicals;
  if (declared.length === 0) return 'none';
  if (declared.length > 1) return 'multiple';
  const [own, target] = [normalizeUrl(url), normalizeUrl(declared[0])];
  return own.ok && target.ok && own.normalizedUrl === target.normalizedUrl ? 'self' : 'other';
}

function directives(observation: HtmlObservation, header: string | null): string[] {
  const words = [observation.head.metaRobots, observation.head.metaGooglebot, header].join(',').toLowerCase().split(/[,\s]+/)
    .filter((word) => /^[a-z][a-z-]{1,30}$/.test(word));
  return [...new Set(words)].slice(0, SNAPSHOT_LIMITS.directives);
}

export type PageSource = { html: string; url: string; robotsHeader: string | null };

export function pageContent(observation: HtmlObservation, source: PageSource): PageContent {
  const content = observation.headings.filter((heading) => heading.landmark !== 'nav' && heading.landmark !== 'footer');
  const headings = content
    .map((heading) => ({ level: heading.level, text: cap(heading.text, SNAPSHOT_LIMITS.heading) }))
    .filter((heading): heading is { level: number; text: string } => heading.text !== null);
  const h1 = headings.find((heading) => heading.level === 1)?.text ?? null;
  return {
    title: cap(observation.head.title, SNAPSHOT_LIMITS.title),
    description: cap(observation.head.metaDescription, SNAPSHOT_LIMITS.description),
    h1,
    headings: headings.slice(0, SNAPSHOT_LIMITS.headings),
    headings_total: headings.length,
    structured_data_types: [...new Set(observation.structuredDataTypes.filter((type) => TYPE_NAME.test(type)))]
      .slice(0, SNAPSHOT_LIMITS.types),
    questions: observation.questions.slice(0, SNAPSHOT_LIMITS.questions).map((question) => ({
      question: cap(question.question, SNAPSHOT_LIMITS.question) ?? '?',
      source: question.sourceKind,
      answer_present: question.answerPresent,
      in_faq_section: question.inFaqSection,
    })),
    questions_total: observation.questions.length,
    business: {
      names: names(observation),
      telephone_declared: observation.entities.some((entity) => entity.kind === 'telephone_present'),
      address_declared: observation.entities.some((entity) => entity.kind === 'address_present'),
    },
    word_count: observation.content.wordCount,
    h1_count: observation.content.h1Count,
    lang: cap(observation.head.lang, SNAPSHOT_LIMITS.lang),
    ...documentFacts(source.html, source.url),
    canonical: canonicalOf(observation, source.url),
    robots_directives: directives(observation, source.robotsHeader),
    trust: trust(headings),
    paragraphs: observation.content.paragraphs,
    lists: observation.content.lists,
    internal_links: observation.content.internalLinks,
  };
}
