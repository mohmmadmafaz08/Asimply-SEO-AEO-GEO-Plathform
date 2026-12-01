import { auditable, clip, observed, signal } from './signals.ts';
import type { PageRule } from './types.ts';

// Heading outline from the rendered DOM. A truncated outline proves what it contains (two H1s are
// two H1s) but can hide what it lacks (an H1, or the heading that bridges a level).

export const headingRules: PageRule[] = [
  {
    id: 'headings.h1.missing', version: 2, category: 'headings', severity: 'medium',
    title: 'No H1 heading found',
    recommendation: 'Add one H1 heading that states the main topic of the page.',
    evaluate: (record) => auditable(record) && signal(record, 'headings') === 'collected' && record.h1_count === 0
      ? { description: 'The rendered page has no top-level (H1) heading.', evidence: { h1_count: 0 } }
      : null,
  },
  {
    id: 'headings.h1.multiple', version: 2, category: 'headings', severity: 'low',
    title: 'More than one H1 heading',
    recommendation: 'Keep one H1 for the main topic and use H2 and H3 for sections.',
    evaluate: (record) => {
      const status = signal(record, 'headings');
      if (!auditable(record) || !observed(status) || record.h1_count === null || record.h1_count < 2) return null;
      const lowerBound = status === 'truncated';
      return {
        description: `The page has ${lowerBound ? 'at least ' : ''}${record.h1_count} H1 headings, which makes its main topic less clear.`,
        evidence: { h1_count: record.h1_count, lower_bound: lowerBound,
          headings: record.headings.filter((h) => h.level === 1).slice(0, 5).map((h) => clip(h.text)) },
      };
    },
  },
  {
    id: 'headings.level_skipped', version: 2, category: 'headings', severity: 'low',
    title: 'Heading levels are skipped',
    recommendation: 'Use heading levels in order (H1, then H2, then H3) so the structure is easy to follow.',
    evaluate: (record) => {
      if (!auditable(record) || signal(record, 'headings') !== 'collected') return null;
      const levels = record.headings;
      const skips = levels.flatMap((heading, index) =>
        index > 0 && heading.level > levels[index - 1].level + 1 ? [index] : []);
      if (skips.length === 0) return null;
      const first = skips[0];
      const from = levels[first - 1].level;
      const to = levels[first].level;
      return {
        description: `An H${from} is followed by an H${to}, which skips a level in the page outline${skips.length > 1 ? ` (${skips.length} skips in total)` : ''}.`,
        evidence: { from_level: from, to_level: to, heading: clip(levels[first].text), skips: skips.length },
      };
    },
  },
];
