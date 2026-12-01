import { auditable, capped, characters, clip, observed, signal, stat } from './signals.ts';
import type { PageRule, PageRuleRecord } from './types.ts';

// Title and meta description from the rendered <head>. Lengths are advisory guidelines (search
// results shorten long snippets), never ranking facts. A head that was not read, or a value cut at
// its storage limit, is never reported as missing or short.

type Field = {
  key: 'title' | 'meta_description';
  rulePrefix: 'metadata.title' | 'metadata.description';
  label: string;
  element: string;
  countStat: string;
  min: number;
  max: number;
  severityMissing: 'medium' | 'low';
};

const FIELDS: Field[] = [
  { key: 'title', rulePrefix: 'metadata.title', label: 'title', element: '<title>', countStat: 'title_count',
    min: 10, max: 60, severityMissing: 'medium' },
  { key: 'meta_description', rulePrefix: 'metadata.description', label: 'meta description',
    element: '<meta name="description">', countStat: 'meta_description_count', min: 50, max: 160, severityMissing: 'low' },
];

const readable = (record: PageRuleRecord) => auditable(record) && observed(signal(record, 'rendered_head'));

function rulesFor(field: Field): PageRule[] {
  const value = (record: PageRuleRecord) => record[field.key];
  const isCapped = (record: PageRuleRecord) => capped(record, field.key);
  const length = (record: PageRuleRecord) => characters(value(record) ?? '');
  return [
    {
      id: `${field.rulePrefix}.missing`, version: 2, category: 'metadata', severity: field.severityMissing,
      title: `Page ${field.label} is missing`,
      recommendation: field.key === 'title'
        ? 'Add a unique, descriptive title that states what the page offers.'
        : 'Add a meta description that summarises the page in one or two sentences.',
      evaluate: (record) => {
        if (!readable(record) || value(record) !== null || isCapped(record)) return null;
        const elements = Number(stat(record, field.countStat) ?? 0);
        return {
          description: elements > 0
            ? `The page has a ${field.element} element, but it is empty.`
            : `No ${field.element} element was found in the rendered page head.`,
          evidence: { [`${field.key === 'title' ? 'title' : 'description'}_elements`]: elements },
        };
      },
    },
    {
      id: `${field.rulePrefix}.long`, version: 2, category: 'metadata', severity: 'low',
      title: `Page ${field.label} is long`,
      recommendation: `Put the most important words first and keep the ${field.label} concise.`,
      evaluate: (record) => {
        if (!readable(record) || value(record) === null || length(record) <= field.max) return null;
        return {
          description: `The ${field.label} has ${isCapped(record) ? 'at least ' : ''}${length(record)} characters. As an advisory guideline, search results often shorten a ${field.label} longer than about ${field.max} characters.`,
          evidence: { length: length(record), length_is_lower_bound: isCapped(record), threshold: field.max, heuristic: true,
            value: clip(value(record) ?? '') },
        };
      },
    },
    {
      id: `${field.rulePrefix}.short`, version: 2, category: 'metadata', severity: 'low',
      title: `Page ${field.label} is short`,
      recommendation: field.key === 'title'
        ? 'Describe what the page offers, for example the main product or service and your brand.'
        : 'Expand the description so it explains what visitors will find on the page.',
      evaluate: (record) => {
        if (!readable(record) || value(record) === null || isCapped(record) || length(record) >= field.min) return null;
        return {
          description: `The ${field.label} has only ${length(record)} characters. As an advisory guideline, it may be too short to describe the page.`,
          evidence: { length: length(record), threshold: field.min, heuristic: true, value: clip(value(record) ?? '') },
        };
      },
    },
  ];
}

export const metadataRules: PageRule[] = FIELDS.flatMap(rulesFor);
