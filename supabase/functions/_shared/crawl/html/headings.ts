import { type Landmark, type ParsedDocument, textOf } from './document.ts';

// The H1–H6 outline in document order, with landmark and question form.

export type HeadingObservation = { level: number; text: string; landmark: Landmark; isQuestion: boolean };

export const MAX_HEADINGS = 200;
const MAX_TEXT = 300;

export function extractHeadings(document: ParsedDocument): { headings: HeadingObservation[]; total: number; h1Count: number } {
  const headings: HeadingObservation[] = [];
  let total = 0;
  let h1Count = 0;
  for (const { element, landmark } of document.elements) {
    const match = /^h([1-6])$/.exec(element.tagName);
    if (!match) continue;
    total += 1;
    if (match[1] === '1') h1Count += 1;
    if (headings.length >= MAX_HEADINGS) continue;
    const text = textOf(element, 2000);
    headings.push({ level: Number(match[1]), text: text.slice(0, MAX_TEXT), landmark, isQuestion: text.endsWith('?') });
  }
  return { headings, total, h1Count };
}
