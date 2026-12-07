// SEO action plan (seo-v2): the estimated effort and the validation method of every recommendation type, and the
// consolidation of overlapping recommendations. Effort is a rough size of the change, not a time estimate; validation
// says how to confirm a change with data Asimply can measure. Nothing here forecasts traffic or revenue.
import type { Draft, Effort, RecommendationType, Related } from './recommendation.ts';
import { significantStems } from './text.ts';

const NEXT_PERIOD = 'the next period of equal length in Search Console';

export const ACTION_PLAN: Record<RecommendationType, { effort: Effort; validation: string }> = {
  low_ctr: { effort: 'low', validation: `After Google shows the new title or snippet, compare this query’s CTR at a similar average position over ${NEXT_PERIOD}.` },
  near_first_page: { effort: 'medium', validation: `Compare the query’s average position and clicks over ${NEXT_PERIOD}.` },
  declining_performance: { effort: 'medium', validation: `Compare the page’s clicks and impressions over ${NEXT_PERIOD} with this one.` },
  metadata_alignment: { effort: 'low', validation: 'Run a new Website Audit to confirm the title and H1, then compare the query’s impressions and CTR over the next period.' },
  possible_overlap: { effort: 'medium', validation: 'After the change, check over the next period whether one page receives most of the query’s impressions.' },
  weak_metadata: { effort: 'low', validation: 'Run a new Website Audit and confirm the title and description findings are gone.' },
  technical_issue_with_demand: { effort: 'medium', validation: 'Run a new Website Audit to confirm the findings are resolved, then inspect the URL in Google.' },
  intent_mismatch: { effort: 'high', validation: `Compare the query’s clicks and CTR for the intended page over ${NEXT_PERIOD}.` },
  topic_coverage: { effort: 'high', validation: 'Run a new Website Audit to confirm a page names the offering in its title and main heading.' },
  emerging_query: { effort: 'low', validation: `Check that the query keeps receiving impressions over ${NEXT_PERIOD}.` },
  declining_query: { effort: 'medium', validation: `Compare the query’s clicks, impressions and position over ${NEXT_PERIOD}.` },
  content_gap: { effort: 'high', validation: 'Run a new Website Audit to confirm the page covers the topic, then watch the query’s impressions and position over the next period.' },
  internal_link: { effort: 'low', validation: 'Run a new Website Audit and confirm the suggested pages now link to the target page.' },
  indexing_conflict: { effort: 'medium', validation: 'Inspect the URL in Google again after the fix and after Google recrawls the page.' },
};

type Suppression = { drop: RecommendationType; keep: RecommendationType; same: (drop: Draft, keep: Draft) => boolean };

const sameQuery = (a: Draft, b: Draft) => a.subject_query !== null && a.subject_query === b.subject_query;
const coversTopic = (topic: Draft, gap: Draft) => {
  const offering = significantStems(topic.subject_topic ?? '');
  const query = new Set(significantStems(gap.subject_query ?? ''));
  return offering.length > 0 && offering.every((item) => query.has(item));
};

/**
 * Overlaps resolved in favour of the more specific, better-evidenced recommendation. The dropped one is listed in the
 * kept one's related items, so nothing disappears silently.
 */
export const SUPPRESSIONS: Suppression[] = [
  // A query no page covers needs content, not a retitled landing page.
  { drop: 'metadata_alignment', keep: 'content_gap', same: sameQuery },
  // Observed search demand for an offering replaces the context-only topic coverage check.
  { drop: 'topic_coverage', keep: 'content_gap', same: coversTopic },
  // A new query already near the first page or under-clicked is handled by that recommendation.
  { drop: 'emerging_query', keep: 'near_first_page', same: sameQuery },
  { drop: 'emerging_query', keep: 'low_ctr', same: sameQuery },
  // A new query no page covers is reported once, as the content gap (its evidence keeps the observed demand).
  { drop: 'emerging_query', keep: 'content_gap', same: sameQuery },
];

function relate(target: Draft, item: Related): void {
  const list = target.related ?? [];
  if (list.length < 10 && !list.some((existing) => existing.type === item.type && existing.title === item.title)) list.push(item);
  target.related = list;
}

export function consolidate(drafts: Draft[]): Draft[] {
  const dropped = new Set<Draft>();
  for (const rule of SUPPRESSIONS) {
    const keepers = drafts.filter((draft) => draft.type === rule.keep);
    for (const draft of drafts) {
      if (draft.type !== rule.drop || dropped.has(draft)) continue;
      const keeper = keepers.find((candidate) => rule.same(draft, candidate));
      if (!keeper) continue;
      dropped.add(draft);
      relate(keeper, { type: draft.type, title: draft.title, relation: 'merged' });
    }
  }
  return drafts.filter((draft) => !dropped.has(draft));
}

/** Recommendations about the same page reference each other (after selection, so only kept items are listed). */
export function linkSamePage(drafts: Draft[]): void {
  const byPage = new Map<string, Draft[]>();
  for (const draft of drafts) {
    if (!draft.subject_page_key_hash) continue;
    byPage.set(draft.subject_page_key_hash, [...(byPage.get(draft.subject_page_key_hash) ?? []), draft]);
  }
  for (const group of byPage.values()) {
    for (const draft of group) {
      for (const other of group) if (other !== draft) relate(draft, { type: other.type, title: other.title, relation: 'same_page' });
    }
  }
}
