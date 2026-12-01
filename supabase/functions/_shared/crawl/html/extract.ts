import { type ContentObservation, extractContent } from './content.ts';
import { parseDocument, type ParseRefusal } from './document.ts';
import { type EntityObservation, extractEntities, MAX_ENTITIES } from './entities.ts';
import { extractHead, type HeadSignals } from './head.ts';
import { extractHeadings, type HeadingObservation, MAX_HEADINGS } from './headings.ts';
import { extractImages, type ImageObservation, MAX_IMAGES } from './images.ts';
import { extractLinks, type LinkObservation, MAX_LINKS } from './links.ts';
import { extractQuestions, MAX_QUESTIONS, type QuestionObservation } from './questions.ts';
import { extractStructuredData, MAX_STRUCTURED_ITEMS, type StructuredDataObservation } from './structured-data.ts';

/** Stored with every page so observations can be traced to the rules that produced them. */
// html-v2 (M4.4 stabilization): main-content region rules changed word counts, content hashes,
// SimHash and content statistics.
// html-v3 (M4.4 hardening, b09d0c0): hidden content is excluded and fingerprints are null for any
// truncated or depth-cut observation, so v3 hashes and SimHash differ from v2 for the same page.
// Fingerprints of different versions must never be compared (fingerprintsComparable).
export const EXTRACTOR_VERSION = 'html-v3';

export type FingerprintRef = { extractorVersion: string | null; contentHash: string | null };

/** Two content fingerprints may be compared only when both exist and share an extractor version. */
export function fingerprintsComparable(a: FingerprintRef, b: FingerprintRef): boolean {
  return a.extractorVersion !== null && a.extractorVersion === b.extractorVersion
    && a.contentHash !== null && b.contentHash !== null;
}

export type TruncatedFamily = 'nodes' | 'content' | 'links' | 'images' | 'headings' | 'questions' | 'structured_data' | 'entities';
/** kept: items stored; total: items found (null when counting stopped at the node limit). */
export type Truncation = Partial<Record<TruncatedFamily, { kept: number; total: number | null }>>;

export type HtmlObservation = {
  head: HeadSignals;
  headings: HeadingObservation[];
  links: LinkObservation[];
  images: ImageObservation[];
  questions: QuestionObservation[];
  structuredData: StructuredDataObservation[];
  structuredDataTypes: string[];
  entities: EntityObservation[];
  content: ContentObservation & { h1Count: number; internalLinks: number; externalLinks: number; nonHttpLinks: number; headingsTotal: number };
  truncation: Truncation;
  embeddedDocumentsExcluded: number;
};

export type ExtractInput = { documentUrl: string; hosts: ReadonlySet<string>; observedIn: 'rendered' | 'source' };

export async function extractHtml(html: string, input: ExtractInput): Promise<HtmlObservation | ParseRefusal> {
  const document = parseDocument(html, input.documentUrl);
  if ('error' in document) return { error: document.error };
  const head = extractHead(document);
  const headings = extractHeadings(document);
  const links = extractLinks(document, input.hosts);
  const images = extractImages(document, input.hosts);
  const structured = extractStructuredData(document, input.observedIn);
  const questions = extractQuestions(document, structured.jsonLd);
  const entities = extractEntities({ document, social: head.social, jsonLd: structured.jsonLd, observedIn: input.observedIn });
  const content = await extractContent(document);

  const truncation: Truncation = {};
  const note = (family: TruncatedFamily, kept: number, total: number, cap: number) => {
    if (total > cap) truncation[family] = { kept, total };
  };
  if (document.depthLimitReached) truncation.nodes = { kept: document.nodesVisited, total: null };
  // kept = words read before the character cap; the total is unknown.
  if (content.textTruncated) truncation.content = { kept: content.wordCount, total: null };
  note('links', links.links.length, links.distinctTotal, MAX_LINKS);
  note('images', images.images.length, images.total, MAX_IMAGES);
  note('headings', headings.headings.length, headings.total, MAX_HEADINGS);
  note('questions', questions.questions.length, questions.total, MAX_QUESTIONS);
  note('structured_data', structured.items.length, structured.total, MAX_STRUCTURED_ITEMS);
  note('entities', entities.entities.length, entities.total, MAX_ENTITIES);

  return {
    head,
    headings: headings.headings,
    links: links.links,
    images: images.images,
    questions: questions.questions,
    structuredData: structured.items,
    structuredDataTypes: [...new Set(structured.items.flatMap((item) => item.types))],
    entities: entities.entities,
    content: {
      ...content, h1Count: headings.h1Count, headingsTotal: headings.total,
      internalLinks: links.internalTotal, externalLinks: links.externalTotal, nonHttpLinks: links.nonHttp,
    },
    truncation,
    embeddedDocumentsExcluded: document.embeddedDocuments,
  };
}
