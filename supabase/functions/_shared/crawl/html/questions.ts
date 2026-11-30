import { attr, descendants, type Element, isElement, type ParsedDocument, textOf } from './document.ts';
import { type JsonLdItem, jsonLdTypes } from './structured-data.ts';

// Question-form content and whether an answer exists in the HTML. Answer text is only counted,
// never kept. Sources: question headings, <details>/<summary>, <dt>/<dd>, FAQ-style buttons
// (accordion answers present only when rendered open), and FAQPage/QAPage JSON-LD.

export type QuestionObservation = {
  sourceKind: 'heading' | 'summary' | 'button' | 'dt' | 'json_ld';
  question: string;
  answerPresent: boolean;
  answerWords: number | null;
  inFaqSection: boolean;
};

export const MAX_QUESTIONS = 100;
const MAX_QUESTION = 300;
const FAQ_HEADING = /\b(faqs?|frequently asked)\b/i;

export function countWords(text: string): number {
  return text.split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word)).length;
}

const isHeading = (element: Element) => /^h[1-6]$/.test(element.tagName);
const isQuestionText = (text: string) => text.length > 1 && text.endsWith('?');

function questionInButton(button: Element): Element | null {
  const inner = descendants(button, 200).find((child) => isQuestionText(textOf(child, 400)) && !/^(div|p|section)$/.test(child.tagName));
  return inner ?? (isQuestionText(textOf(button, 400)) ? button : null);
}

type Sibling = Element['childNodes'][number];

function siblingsAfter(element: Element): Sibling[] {
  const siblings = element.parentNode?.childNodes ?? [];
  return siblings.slice(siblings.indexOf(element) + 1);
}

/** An element that starts a new question, which ends the previous question's answer. */
function startsQuestion(element: Element): boolean {
  if (isHeading(element)) return true;
  if (element.tagName === 'details' || element.tagName === 'dl') return true;
  return element.tagName === 'button' && questionInButton(element) !== null;
}

function answerAfter(heading: Element): number {
  let words = 0;
  for (const sibling of siblingsAfter(heading)) {
    if (isElement(sibling) && startsQuestion(sibling)) break;
    words += countWords(sibling.nodeName === '#text' ? (sibling as unknown as { value: string }).value : isElement(sibling) ? textOf(sibling, 20_000) : '');
  }
  return words;
}

function inFaqSection(element: Element): boolean {
  for (let parent = element.parentNode; parent && isElement(parent); parent = parent.parentNode) {
    if (parent.tagName === 'body' || parent.tagName === 'html' || parent.tagName === 'main') return false;
    if (/faq/i.test(`${attr(parent, 'id') ?? ''} ${attr(parent, 'class') ?? ''}`)) return true;
    if (descendants(parent, 2000).some((child) => isHeading(child) && FAQ_HEADING.test(textOf(child, 200)))) return true;
  }
  return false;
}

function observation(sourceKind: QuestionObservation['sourceKind'], question: string, words: number, element: Element | null): QuestionObservation {
  return {
    sourceKind, question: question.slice(0, MAX_QUESTION), answerPresent: words > 0, answerWords: words > 0 ? words : null,
    inFaqSection: element ? inFaqSection(element) : false,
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
      questions.push(observation('json_ld', name.replace(/\s+/g, ' ').trim(), typeof text === 'string' ? countWords(text) : 0, null));
    }
  }
  return questions;
}

export function extractQuestions(document: ParsedDocument, jsonLd: JsonLdItem[]): { questions: QuestionObservation[]; total: number } {
  const found: QuestionObservation[] = [];
  for (const { element } of document.elements) {
    if (isHeading(element)) {
      const text = textOf(element, 400);
      if (isQuestionText(text)) found.push(observation('heading', text, answerAfter(element), element));
    } else if (element.tagName === 'summary') {
      const text = textOf(element, 400);
      const details = element.parentNode && isElement(element.parentNode) && element.parentNode.tagName === 'details' ? element.parentNode : null;
      if (isQuestionText(text) && details) found.push(observation('summary', text, countWords(textOf(details, 20_000)) - countWords(text), element));
    } else if (element.tagName === 'dt') {
      const text = textOf(element, 400);
      if (!isQuestionText(text)) continue;
      let words = 0;
      for (const sibling of siblingsAfter(element)) {
        if (isElement(sibling) && sibling.tagName === 'dt') break;
        if (isElement(sibling) && sibling.tagName === 'dd') words += countWords(textOf(sibling, 20_000));
      }
      found.push(observation('dt', text, words, element));
    } else if (element.tagName === 'button') {
      const questionElement = questionInButton(element);
      if (!questionElement) continue;
      const text = textOf(questionElement, 400);
      const controlled = attr(element, 'aria-controls');
      const target = controlled ? document.elements.find((visited) => attr(visited.element, 'id') === controlled)?.element : undefined;
      const words = countWords(textOf(element, 20_000)) - countWords(text) + (target ? countWords(textOf(target, 20_000)) : 0);
      found.push(observation('button', text, Math.max(words, 0), element));
    }
  }
  const all = [...found, ...fromJsonLd(jsonLd)];
  return { questions: all.slice(0, MAX_QUESTIONS), total: all.length };
}
