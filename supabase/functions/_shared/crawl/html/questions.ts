import {
  ancestorMatcher, attr, collectText, descendants, type Element, isElement, type ParsedDocument, textOf, traversal,
} from './document.ts';
import { type JsonLdItem, jsonLdTypes } from './structured-data.ts';

// Question-form content and whether an answer exists in the HTML. Answer text is only counted,
// never kept. Sources: question headings, <details>/<summary>, <dt>/<dd>, FAQ-style buttons
// (accordion answers present only when rendered open), and FAQPage/QAPage JSON-LD.
//
// Work stays linear in the document: one pass finds every question (bounded text per candidate);
// answers and FAQ context are measured only for the questions that are stored (MAX_QUESTIONS),
// with an id map for aria-controls and memoized ancestor lookups. Every question is still counted.

export type QuestionObservation = {
  sourceKind: 'heading' | 'summary' | 'button' | 'dt' | 'json_ld';
  question: string;
  answerPresent: boolean;
  answerWords: number | null;
  /** The answer text reached MAX_ANSWER_CHARS, so answerWords is a lower bound. */
  answerWordsCapped: boolean;
  inFaqSection: boolean;
};

export const MAX_QUESTIONS = 100;
const MAX_QUESTION = 300;
/** Text read per question when measuring its answer; answer_words counts words in at most this much. */
export const MAX_ANSWER_CHARS = 20_000;
/** How far up a button looks for the heading that wraps it (accordion markup is shallow). */
const HEADING_WRAP_DEPTH = 8;
const FAQ_HEADING = /\b(faqs?|frequently asked)\b/i;

export function countWords(text: string): number {
  return text.split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word)).length;
}

const isHeading = (element: Element) => /^h[1-6]$/.test(element.tagName);
const isQuestionText = (text: string) => text.length > 1 && text.endsWith('?');
const isBoundary = (element: Element) => element.tagName === 'body' || element.tagName === 'html' || element.tagName === 'main';

type Candidate = {
  kind: 'heading' | 'summary' | 'button' | 'dt'; element: Element; text: string; questionElement: Element;
  /** For a heading that wraps a button asking the same question: that button (its answer link counts). */
  control?: Element;
};
type Measured = { words: number; capped: boolean };

function questionInButton(button: Element): Element | null {
  const inner = descendants(button, 200).find((child) => isQuestionText(textOf(child, 400)) && !/^(div|p|section)$/.test(child.tagName));
  return inner ?? (isQuestionText(textOf(button, 400)) ? button : null);
}

/** The heading a button sits in, if any (a WAI accordion: <h3><button>question?</button></h3>). */
function wrappingHeading(button: Element): Element | null {
  let node = button.parentNode;
  for (let depth = 0; depth < HEADING_WRAP_DEPTH && node && isElement(node); depth += 1, node = node.parentNode) {
    traversal.visits += 1;
    if (isHeading(node)) return node;
  }
  return null;
}

/** One pass over the document: every question element, with bounded text per candidate. */
function findQuestions(document: ParsedDocument): { candidates: Candidate[]; questionButtons: Set<Element> } {
  const candidates: Candidate[] = [];
  const headingQuestions = new Map<Element, Candidate>();
  const questionButtons = new Set<Element>();
  for (const { element } of document.elements) {
    if (isHeading(element)) {
      const text = textOf(element, 400);
      if (!isQuestionText(text)) continue;
      const candidate: Candidate = { kind: 'heading', element, text, questionElement: element };
      headingQuestions.set(element, candidate);
      candidates.push(candidate);
    } else if (element.tagName === 'summary') {
      const parent = element.parentNode;
      if (!parent || !isElement(parent) || parent.tagName !== 'details') continue;
      const text = textOf(element, 400);
      if (isQuestionText(text)) candidates.push({ kind: 'summary', element, text, questionElement: element });
    } else if (element.tagName === 'dt') {
      const text = textOf(element, 400);
      if (isQuestionText(text)) candidates.push({ kind: 'dt', element, text, questionElement: element });
    } else if (element.tagName === 'button') {
      const questionElement = questionInButton(element);
      if (!questionElement) continue;
      questionButtons.add(element);
      const text = textOf(questionElement, 400);
      const heading = wrappingHeading(element);
      const headingCandidate = heading ? headingQuestions.get(heading) : undefined;
      // The heading already records this question; the button is its control, not a second
      // question. The heading keeps the button so its explicit answer link is not lost.
      if (headingCandidate && headingCandidate.text === text) {
        headingCandidate.control ??= element;
        continue;
      }
      candidates.push({ kind: 'button', element, text, questionElement });
    }
  }
  return { candidates, questionButtons };
}

/** Words in the siblings after an element, up to a stop sibling, reading at most MAX_ANSWER_CHARS. */
function wordsInSiblingsAfter(element: Element, stop: (sibling: Element) => boolean, include: (sibling: Element) => boolean): Measured {
  const siblings = element.parentNode?.childNodes ?? [];
  let words = 0;
  let budget = MAX_ANSWER_CHARS;
  let capped = false;
  for (let i = siblings.indexOf(element) + 1; i < siblings.length; i += 1) {
    const sibling = siblings[i];
    traversal.visits += 1;
    let text = '';
    if (sibling.nodeName === '#text') {
      const value = (sibling as unknown as { value: string }).value;
      text = value.slice(0, Math.max(budget, 0));
      // Capped only when unread text with content remains.
      capped = value.slice(text.length).trim() !== '';
    } else if (isElement(sibling)) {
      if (stop(sibling)) break;
      if (!include(sibling)) continue;
      if (budget <= 0) {
        capped = true;
        break;
      }
      const read = collectText(sibling, budget);
      text = read.text;
      capped ||= read.truncated;
    }
    budget -= text.length;
    words += countWords(text);
    if (capped) break;
  }
  return { words, capped };
}

/** Answer evidence of a button: its own text beyond the question, plus its aria-controls target. */
function buttonAnswer(button: Element, question: string, byId: () => Map<string, Element>): (Measured & { linked: boolean }) {
  const controlled = attr(button, 'aria-controls')?.trim();
  const target = controlled ? byId().get(controlled) : undefined;
  const own = collectText(button, MAX_ANSWER_CHARS);
  const linked = target ? collectText(target, MAX_ANSWER_CHARS) : { text: '', truncated: false };
  return {
    words: Math.max(countWords(own.text) - countWords(question), 0) + countWords(linked.text),
    capped: own.truncated || linked.truncated,
    linked: target !== undefined,
  };
}

function faqSectionTest(document: ParsedDocument): (element: Element) => boolean {
  // Containers of an FAQ heading, found once: each heading marks its ancestors up to the first
  // already-marked one, so the whole set costs one walk per element at most.
  const containers = new Set<Element>();
  for (const { element } of document.elements) {
    if (!isHeading(element) || !FAQ_HEADING.test(textOf(element, 200))) continue;
    for (let node = element.parentNode; node && isElement(node) && !isBoundary(node) && !containers.has(node); node = node.parentNode) {
      traversal.visits += 1;
      containers.add(node);
    }
  }
  const inFaq = ancestorMatcher(
    (node) => containers.has(node) || /faq/i.test(`${attr(node, 'id') ?? ''} ${attr(node, 'class') ?? ''}`),
    isBoundary,
  );
  return (element) => {
    const parent = element.parentNode;
    return parent && isElement(parent) ? inFaq(parent) : false;
  };
}

function idIndex(document: ParsedDocument): Map<string, Element> {
  const byId = new Map<string, Element>();
  for (const { element } of document.elements) {
    const id = attr(element, 'id');
    if (id && !byId.has(id)) byId.set(id, element);
  }
  return byId;
}

function measure(candidate: Candidate, context: {
  questionButtons: Set<Element>; byId: () => Map<string, Element>; inFaq: (element: Element) => boolean;
}): QuestionObservation {
  const { element, text } = candidate;
  let answer: Measured;
  if (candidate.kind === 'heading') {
    // An explicit aria-controls link from the heading's own button is the strongest evidence; the
    // position-based answer (siblings up to the next question) is used only without one.
    const linked = candidate.control ? buttonAnswer(candidate.control, text, context.byId) : null;
    const startsQuestion = (sibling: Element) => isHeading(sibling) || sibling.tagName === 'details' || sibling.tagName === 'dl'
      || context.questionButtons.has(sibling);
    answer = linked?.linked ? linked : wordsInSiblingsAfter(element, startsQuestion, () => true);
  } else if (candidate.kind === 'summary') {
    const details = collectText(element.parentNode as Element, MAX_ANSWER_CHARS);
    answer = { words: Math.max(countWords(details.text) - countWords(text), 0), capped: details.truncated };
  } else if (candidate.kind === 'dt') {
    answer = wordsInSiblingsAfter(element, (sibling) => sibling.tagName === 'dt', (sibling) => sibling.tagName === 'dd');
  } else {
    answer = buttonAnswer(element, text, context.byId);
  }
  const words = answer.words;
  return {
    sourceKind: candidate.kind, question: text.slice(0, MAX_QUESTION), answerPresent: words > 0, answerWords: words > 0 ? words : null,
    answerWordsCapped: answer.capped, inFaqSection: context.inFaq(element),
  };
}

function fromJsonLd(items: JsonLdItem[]): QuestionObservation[] {
  const questions: QuestionObservation[] = [];
  for (const item of items) {
    const types = jsonLdTypes(item);
    if (!types.includes('FAQPage') && !types.includes('QAPage')) continue;
    const entities = Array.isArray(item.mainEntity) ? item.mainEntity : [item.mainEntity];
    for (const entity of entities) {
      if (!entity || typeof entity !== 'object') continue;
      const name = (entity as JsonLdItem).name;
      if (typeof name !== 'string' || !name.trim()) continue;
      const answer = (entity as JsonLdItem).acceptedAnswer ?? (entity as JsonLdItem).suggestedAnswer;
      const first = Array.isArray(answer) ? answer[0] : answer;
      const text = first && typeof first === 'object' ? (first as JsonLdItem).text : undefined;
      const words = typeof text === 'string' ? countWords(text) : 0;
      questions.push({
        sourceKind: 'json_ld', question: name.replace(/\s+/g, ' ').trim().slice(0, MAX_QUESTION),
        answerPresent: words > 0, answerWords: words > 0 ? words : null, answerWordsCapped: false, inFaqSection: false,
      });
    }
  }
  return questions;
}

export function extractQuestions(document: ParsedDocument, jsonLd: JsonLdItem[]): { questions: QuestionObservation[]; total: number } {
  const { candidates, questionButtons } = findQuestions(document);
  let byId: Map<string, Element> | null = null;
  const context = { questionButtons, byId: () => (byId ??= idIndex(document)), inFaq: faqSectionTest(document) };
  const fromDom = candidates.slice(0, MAX_QUESTIONS).map((candidate) => measure(candidate, context));
  const structured = fromJsonLd(jsonLd);
  const stored = [...fromDom, ...structured].slice(0, MAX_QUESTIONS);
  return { questions: stored, total: candidates.length + structured.length };
}
