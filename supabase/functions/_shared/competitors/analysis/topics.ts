// Topics and questions. A topic is "dedicated" when a page other than the homepage names it in its title, main heading
// or address, "mentioned" when only a subheading, description, introduction or the homepage names it. On the project's
// own site "not found" is said only when enough of the site was seen; otherwise the state is "uncertain". On a
// competitor it always means "not seen in the sample".
import type { AnalysisInputs, OwnCoverage, QuestionTopic, Quote, Site, SitePage, Topic, TopicCell, TopicState } from './types.ts';
import { allStems, hasAll, mentionsBrand, share, similarity, slug, topicLabel, topicStems } from './words.ts';

const MAX_QUOTES = 3;
const MAX_OTHER_TOPICS = 24;
const SAME_TOPIC = 0.6;
const pathText = (url: string) => url.replace(/^https?:\/\/[^/]+/, '').replace(/[/_.?=&%-]+/g, ' ');

export const quote = (site: Site, page: SitePage, text: string, where: string): Quote =>
  ({ competitor_id: site.own ? null : site.id, domain: site.domain, text: text.slice(0, 220), where, url: page.url });

/** The strongest place a page names the stems, or null. Articles never count as a dedicated page. */
function placeIn(site: Site, page: SitePage, stems: string[]): { state: 'dedicated' | 'mentioned'; quote: Quote } | null {
  const prominent: [string | null, string][] = [[page.h1, 'Main heading'], [page.title, 'Page title']];
  const named = prominent.find(([text]) => text && hasAll(allStems(text), stems));
  if (named || (page.kind !== 'homepage' && hasAll(allStems(pathText(page.url)), stems))) {
    const [text, where] = named ?? [page.h1 ?? page.title ?? page.url, 'Page address'];
    return { state: page.kind === 'homepage' || page.kind === 'article' ? 'mentioned' : 'dedicated', quote: quote(site, page, text ?? '', where) };
  }
  const others: [string | null, string][] = [...page.headings.map((text): [string, string] => [text, 'Heading']), [page.description, 'Meta description'], [page.lead, 'Introduction']];
  const mention = others.find(([text]) => text && hasAll(allStems(text), stems));
  return mention ? { state: 'mentioned', quote: quote(site, page, mention[0] ?? '', mention[1]) } : null;
}

export function topicCell(site: Site, phrase: string, missing: TopicState): TopicCell {
  const stems = topicStems(phrase);
  const found = site.pages.flatMap((page) => placeIn(site, page, stems) ?? []);
  const dedicated = found.filter((item) => item.state === 'dedicated');
  const best = dedicated.length > 0 ? dedicated : found;
  return { id: site.id, state: best[0]?.state ?? missing, quotes: best.slice(0, MAX_QUOTES).map((item) => item.quote) };
}

export const missingState = (coverage: OwnCoverage): TopicState => (coverage.level === 'complete' ? 'not_found' : 'uncertain');

/** Service topics competitors give a page of their own, beyond the project's offerings, grouped across competitors. */
function otherServices(competitors: Site[], offerings: string[]): { label: string; stems: string[] }[] {
  const groups: { label: string; stems: string[] }[] = [];
  const offeringStems = offerings.map(topicStems);
  for (const site of competitors) {
    for (const page of site.pages.filter((item) => item.kind === 'service')) {
      // The page already counts for one of the project's offerings, whatever its heading calls it.
      if (offeringStems.some((wanted) => placeIn(site, page, wanted)?.state === 'dedicated')) continue;
      const label = topicLabel(page.h1, page.title, site.brands);
      if (!label) continue;
      const stems = topicStems(label);
      if (groups.some((group) => similarity(group.stems, stems) >= SAME_TOPIC)) continue;
      groups.push({ label, stems });
    }
  }
  return groups.slice(0, MAX_OTHER_TOPICS);
}

export function buildTopics(own: Site, competitors: Site[], inputs: AnalysisInputs, coverage: OwnCoverage): Topic[] {
  const offerings = inputs.business?.productsServices.slice(0, 12) ?? [];
  const missing = missingState(coverage);
  const row = (label: string, kind: Topic['kind'], relevance: string): Topic => ({ key: slug(label), label, kind, relevance,
    own: topicCell(own, label, missing), competitors: competitors.map((site) => topicCell(site, label, 'not_found')) });
  const topics = offerings.map((label) => row(label, 'offering', 'Listed as your product or service in the business context.'));
  const business = allStems(...offerings.map((item) => topicStems(item).join(' ')), topicStems(inputs.business?.industry ?? '').join(' '));
  for (const { label, stems } of otherServices(competitors, offerings)) {
    const shared = stems.filter((stem) => business.has(stem));
    topics.push(shared.length > 0
      ? row(label, 'related', `Shares "${shared.join(', ')}" with your products, services or industry.`)
      : row(label, 'other', 'Not connected to your business context by name. Only you know whether you offer it.'));
  }
  const seen = new Set<string>();
  return topics.filter((topic) => !seen.has(topic.key) && seen.add(topic.key));
}

const DECISION = /\b(how much|cost|price|pricing|how long|timeline|process|what (is|are) included|refund|guarantee|support|maintenance|payment|choose)\b/i;
const MAX_QUESTIONS = 40;
const ANSWERED_SHARE = 0.7;

/** Customer questions competitors answer. Questions about the competitor itself (its name) are left out. */
export function buildQuestions(own: Site, competitors: Site[], inputs: AnalysisInputs, coverage: OwnCoverage): QuestionTopic[] {
  const offerings = inputs.business?.productsServices ?? [];
  const ownTexts = own.pages.flatMap((page) => [...page.questions, ...page.headings, page.h1, page.title]).filter(Boolean).map((text) => allStems(text));
  const rows: (QuestionTopic & { stems: string[] })[] = [];
  for (const site of competitors) {
    for (const page of site.pages) {
      for (const text of page.questions) {
        const stems = [...allStems(text)];
        if (!text.trim().endsWith('?') || text.length > 160 || stems.length < 1 || mentionsBrand(text, site.brands)) continue;
        const item = quote(site, page, text, 'Question');
        const same = rows.find((row) => similarity(row.stems, stems) >= ANSWERED_SHARE);
        if (same) {
          if (!same.asked_by.some((entry) => entry.competitor_id === site.id)) same.asked_by.push(item);
          continue;
        }
        const offering = offerings.find((name) => hasAll(new Set([...stems, ...allStems(page.h1, page.title)]), topicStems(name))) ?? null;
        const answered = ownTexts.some((found) => share(found, stems) >= ANSWERED_SHARE);
        rows.push({ stems, key: slug(text), question: text, offering, kind: offering ? 'offering' : DECISION.test(text) ? 'decision' : 'other',
          own: answered ? 'answered' : coverage.level === 'complete' ? 'not_found' : 'uncertain', asked_by: [item] });
      }
    }
  }
  const rank = { offering: 0, decision: 1, other: 2 } as const;
  return rows.sort((a, b) => rank[a.kind] - rank[b.kind] || b.asked_by.length - a.asked_by.length).slice(0, MAX_QUESTIONS).map(({ stems: _stems, ...row }) => row);
}
