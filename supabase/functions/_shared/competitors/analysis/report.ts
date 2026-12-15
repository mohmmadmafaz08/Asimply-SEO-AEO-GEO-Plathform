// The whole comparison for one project: pure, deterministic, and useful without any AI.
import { COMPETITOR_CRAWLER_VERSION } from '../limits.ts';
import type { CompetitorSnapshot } from '../snapshot.ts';
import { buildKeywords, type CompetitiveKeyword } from './keywords.ts';
import { buildOpportunities } from './opportunities.ts';
import { buildPositioning, type Positioning } from './positioning.ts';
import { buildSites, inspected } from './sites.ts';
import { buildTechnical, type TechnicalRow } from './technical.ts';
import { buildQuestions, buildTopics } from './topics.ts';
import { COMPETITOR_ENGINE_VERSION, type AnalysisInputs, type Opportunity, type OwnCoverage, type QuestionTopic, type Relevance, type Topic } from './types.ts';

export type SiteSummary = { id: string; domain: string; name: string; own: boolean; relevance: Relevance; crawled_at: string | null; last_failed: boolean;
  pages_inspected: number; pages_not_read: number; pages_listed: number | null; list_complete: boolean; stop_reason: string | null };

export type CompetitorReport = {
  engine_version: string; crawler_version: string; generated_at: string; has_business_context: boolean;
  own_coverage: OwnCoverage; sites: SiteSummary[]; topics: Topic[]; questions: QuestionTopic[]; positioning: Positioning[];
  technical: TechnicalRow[]; keywords: CompetitiveKeyword[]; limitations: string[];
};

type Identity = Pick<SiteSummary, 'id' | 'domain' | 'name' | 'own' | 'relevance' | 'crawled_at' | 'last_failed'>;

const summary = (identity: Identity, snapshot: CompetitorSnapshot | null): SiteSummary => ({
  ...identity, pages_inspected: inspected(snapshot).length, pages_not_read: (snapshot?.pages.length ?? 0) - inspected(snapshot).length,
  pages_listed: snapshot && snapshot.sitemap.files_fetched > 0 ? snapshot.sitemap.candidates : null,
  list_complete: snapshot?.sitemap.listed_complete ?? false, stop_reason: snapshot?.stop_reason ?? null,
});

function limitations(inputs: AnalysisInputs, coverage: OwnCoverage): string[] {
  const lines = [
    'Each website is represented by its homepage and up to ten pages from its sitemap. Other pages were not read.',
    'Traffic, rankings, search volume, backlinks, authority, revenue and market share of competitors are not known and are not estimated.',
    'Only the source HTML of public pages is read. Text that a page adds with JavaScript can be missing.',
    'Topics and questions are matched by their words, in English. A different wording or language can be missed.',
    'More content, or different content, is not evidence of more success.',
  ];
  if (coverage.level !== 'complete') lines.unshift(coverage.detail);
  if (!inputs.business) lines.unshift('The business context is empty, so services, keywords and most opportunities cannot be matched to your business.');
  if (inputs.competitors.some((item) => item.lastFailed)) lines.unshift('At least one competitor could not be read in the latest analysis. Its last readable pages, if any, are used and dated.');
  return lines;
}

export function buildReport(inputs: AnalysisInputs, now: number): { report: CompetitorReport; opportunities: Opportunity[] } {
  const { own, competitors, coverage } = buildSites(inputs, now);
  const topics = buildTopics(own, competitors, inputs, coverage);
  const questions = buildQuestions(own, competitors, inputs, coverage);
  const sites = [own, ...competitors];
  const report: CompetitorReport = {
    engine_version: COMPETITOR_ENGINE_VERSION, crawler_version: COMPETITOR_CRAWLER_VERSION, generated_at: new Date(now).toISOString(),
    has_business_context: inputs.business !== null, own_coverage: coverage, topics, questions,
    sites: [
      summary({ id: 'own', domain: inputs.project.domain, name: inputs.project.name, own: true, relevance: 'unknown', crawled_at: inputs.own.crawledAt, last_failed: false }, inputs.own.snapshot),
      ...inputs.competitors.map((item) => summary({ id: item.id, domain: item.domain, name: item.name ?? item.domain, own: false, relevance: item.relevance,
        crawled_at: item.crawledAt, last_failed: item.lastFailed }, item.snapshot)),
    ],
    positioning: sites.filter((site) => site.pages.length > 0).map((site) => buildPositioning(site, topics, inputs)),
    technical: buildTechnical(sites.map((site) => ({ id: site.id, snapshot: site.snapshot }))),
    keywords: buildKeywords(topics, questions, own, competitors, inputs), limitations: limitations(inputs, coverage),
  };
  return { report, opportunities: buildOpportunities(own, competitors, topics, questions, inputs, coverage) };
}
