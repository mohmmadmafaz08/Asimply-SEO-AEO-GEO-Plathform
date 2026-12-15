// What the comparison reads and produces. Everything comes from pages Asimply inspected, the business context the team
// wrote, the Website Audit and Search Console. No traffic, ranking, search volume, backlink or authority figure exists
// here, because none is known for a competitor.
import type { CompetitorSnapshot } from '../snapshot.ts';
import type { PageKind } from '../page-kind.ts';

/** Bump whenever a rule, threshold, word list or output shape changes. */
export const COMPETITOR_ENGINE_VERSION = 'compete-v1';

export type Relevance = 'high' | 'medium' | 'low' | 'unknown';
export type CompetitorInput = { id: string; domain: string; name: string | null; relevance: Relevance;
  snapshot: CompetitorSnapshot | null; crawledAt: string | null;
  /** The latest analysis ended without inspected pages, so the snapshot above is an earlier one. */
  lastFailed: boolean };

export type AuditPageInput = { url: string; url_key_hash: string | null; title: string | null; meta_description: string | null;
  fetch_status: string; headings: { level: number; text: string; landmark: string }[] };

export type AnalysisInputs = {
  project: { domain: string; name: string; verified: boolean };
  business: { industry: string; productsServices: string[]; targetLocations: string[]; targetAudience: string } | null;
  own: { snapshot: CompetitorSnapshot | null; crawledAt: string | null };
  audit: { scope: string; finishedAt: string | null; pages: AuditPageInput[] } | null;
  competitors: CompetitorInput[];
  /** Search Console queries with impressions in the last collected 28 days, and saved keywords. */
  queries: string[];
  savedKeywords: string[];
};

/** One inspected page in the shape every rule reads. */
export type SitePage = { url: string; kind: PageKind; title: string | null; description: string | null; h1: string | null; lead: string | null;
  headings: string[]; questions: string[]; types: string[]; places: string[]; words: number | null; pageKey: string | null;
  source: 'sample' | 'audit' };

export type Site = { id: string; domain: string; name: string; own: boolean; relevance: Relevance; brands: string[]; pages: SitePage[];
  snapshot: CompetitorSnapshot | null };

/** How much of the project's own site was seen. Only 'complete' supports saying something was not found. */
export type OwnCoverage = { level: 'complete' | 'partial' | 'none'; detail: string; samplePages: number; auditPages: number };

export type Quote = { competitor_id: string | null; domain: string; text: string; where: string; url: string };

export type TopicState = 'dedicated' | 'mentioned' | 'not_found' | 'uncertain';
export type TopicCell = { id: string; state: TopicState; quotes: Quote[] };
export type Topic = { key: string; label: string; kind: 'offering' | 'related' | 'other'; relevance: string; own: TopicCell; competitors: TopicCell[] };

export type QuestionTopic = { key: string; question: string; offering: string | null; kind: 'offering' | 'decision' | 'other'; own: 'answered' | 'not_found' | 'uncertain';
  asked_by: Quote[] };

export type OpportunityType = 'missing_service_coverage' | 'weak_topic_coverage' | 'related_service' | 'missing_questions' | 'unclear_positioning'
  | 'location_coverage' | 'structured_data' | 'decision_support' | 'industry_content' | 'content_expansion' | 'internal_linking' | 'differentiation';
export type Level = 'high' | 'medium' | 'low';
export type Opportunity = {
  key: string; type: OpportunityType; group: 'content' | 'positioning' | 'technical' | 'differentiation';
  /** observed_gap: enough of the own site was seen; uncertain_gap: check the own site first; improvement: an existing page; strength: seen only here. */
  basis: 'observed_gap' | 'uncertain_gap' | 'improvement' | 'strength';
  title: string; opportunity: string; topic: string | null; evidence: Quote[]; own_evidence: Quote[]; project_page: string | null; page_key: string | null;
  relevance: Level; relevance_reason: string; action: string; priority: Level; priority_rationale: string; effort: Level; verification: string;
  limitations: string; action_types: ('set_seo_title' | 'set_meta_description')[];
};
