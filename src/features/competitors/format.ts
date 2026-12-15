import type { Tone } from '@/src/components/shared/Dot';
import type {
  Competitor, CompetitorChange, CompetitorOpportunity, CompetitorRelevance, CompetitorRun, OpportunityGroup, QuestionTopic, ReportSite, TechnicalCell, TopicState,
} from '@/src/lib/api/competitorSchemas';
import type { DecisionFilter } from './competitorParams';

// Wording for Competitor Intelligence. Everything is an observation of public pages or a fixed-rule reading of them:
// no text here says that a competitor performs better, and "not seen" never means "does not exist".

export const MAX_COMPETITORS = 5;
export const RELEVANCE_LABELS: Record<CompetitorRelevance, string> = { high: 'Direct competitor', medium: 'Partly overlapping', low: 'Little overlap', unknown: 'Not rated' };
export const SOURCE_LABELS: Record<Competitor['source'], string> = { business_context: 'Listed in your business context', manual: 'Added by your team' };
export const FREQUENCY_LABELS = { off: 'Only when you ask', weekly: 'Every week', monthly: 'Every month' } as const;

export const STOP_LABELS: Record<string, string> = {
  completed: 'All selected pages were tried', time_limit: 'Stopped at the time limit', request_limit: 'Stopped at the request limit',
  robots_unavailable: 'robots.txt could not be read, so no page was requested', homepage_failed: 'The homepage could not be read',
};
export const OUTCOME_LABELS: Record<string, string> = {
  ok: 'Read', robots_disallowed: 'Not read: robots.txt disallows it', redirected_offsite: 'Not read: redirects to another website', too_large: 'Not read: too large',
  timeout: 'Not read: no answer in time', http_error: 'Not read: error status', not_html: 'Not read: not a web page', blocked_address: 'Not read: not a public address',
  fetch_failed: 'Not read: request failed', parse_failed: 'Not read: the HTML could not be processed', duplicate: 'Same page as another one', skipped_limit: 'Not read: limit reached',
};
export const PAGE_KIND_LABELS: Record<string, string> = { homepage: 'Homepage', service: 'Service', pricing: 'Pricing', about: 'About', case_study: 'Case study', faq: 'FAQ',
  industry: 'Industry', process: 'Process', comparison: 'Comparison', contact: 'Contact', location: 'Location', article: 'Article', other: 'Other' };
export const TRUST_LABELS: Record<string, string> = { testimonials: 'Testimonials', case_studies: 'Case studies', certifications: 'Certifications', awards: 'Awards',
  guarantee: 'Guarantee', experience: 'Experience', clients: 'Clients', partners: 'Partners' };

const RUN_ERRORS: Record<string, string> = {
  NO_PAGES_READ: 'No competitor page could be read.', DISPATCH_FAILED: 'The analysis could not be queued. Try again shortly.',
  STALE: 'The analysis stopped progressing and was ended.', ANALYSIS_FAILED: 'The analysis failed. Earlier results are still shown.',
};

export const isActive = (run: CompetitorRun | undefined) => run?.status === 'queued' || run?.status === 'running';

/** One sentence on how an analysis went, with the real counts. */
export function runText(run: CompetitorRun): string {
  if (run.status === 'queued') return 'Waiting to start.';
  if (run.status === 'running') return `Reading the public pages of ${run.sites_total} websites, slowly and one after another. This takes a few minutes.`;
  if (run.status === 'failed') return RUN_ERRORS[run.error_code ?? ''] ?? RUN_ERRORS.ANALYSIS_FAILED;
  const parts = [`${run.sites_read} of ${run.sites_total} website${run.sites_total === 1 ? '' : 's'} read`];
  if (run.sites_reused > 0) parts.push(`${run.sites_reused} reused from the last 12 hours`);
  if (run.sites_failed > 0) parts.push(`${run.sites_failed} could not be read`);
  return `${parts.join(', ')}.`;
}
export const RUN_TONES: Record<CompetitorRun['status'], Tone> = { queued: 'accent', running: 'accent', succeeded: 'success', partial: 'medium', failed: 'critical' };
export const RUN_LABELS: Record<CompetitorRun['status'], string> = { queued: 'Queued', running: 'Running', succeeded: 'Completed', partial: 'Partly completed', failed: 'Failed' };

export function analysisStatus(competitor: Competitor): { text: string; tone: Tone } {
  if (!competitor.last) return { text: 'Not analysed yet', tone: 'neutral' };
  return competitor.last.usable ? { text: `${competitor.last.pages_read} page${competitor.last.pages_read === 1 ? '' : 's'} read`, tone: 'success' }
    : { text: STOP_LABELS[competitor.last.stop_reason] ?? 'Could not be read', tone: 'medium' };
}

/** What was seen of a website, and what was not. */
export function coverageText(site: ReportSite): string {
  if (site.pages_inspected === 0) return site.last_failed || site.stop_reason ? STOP_LABELS[site.stop_reason ?? ''] ?? 'No page could be read' : 'Not analysed yet';
  const pages = `${site.pages_inspected} page${site.pages_inspected === 1 ? '' : 's'} read`;
  const listed = site.pages_listed === null ? 'no sitemap found' : `${site.pages_listed}${site.list_complete ? '' : '+'} listed in the sitemap`;
  const limited = site.stop_reason === 'time_limit' || site.stop_reason === 'request_limit';
  const missed = site.pages_not_read === 0 ? '' : ` · ${site.pages_not_read} not read${limited ? ` (${STOP_LABELS[site.stop_reason ?? ''].toLowerCase()})` : ''}`;
  return `${pages} · ${listed}${missed}`;
}

export const STATE_LABELS: Record<TopicState, string> = { dedicated: 'Own page', mentioned: 'Mentioned', not_found: 'Not seen', uncertain: 'Not known' };
export const STATE_TONES: Record<TopicState, Tone> = { dedicated: 'success', mentioned: 'medium', not_found: 'neutral', uncertain: 'neutral' };
export const STATE_HELP: Record<TopicState, string> = {
  dedicated: 'A page names the topic in its title, main heading or address.', mentioned: 'A subheading, description or the homepage names it.',
  not_found: 'None of the inspected pages names it. Other pages may.', uncertain: 'Too little of your website was seen to say.',
};
export const ANSWER_LABELS: Record<QuestionTopic['own'], string> = { answered: 'Answered on your website', not_found: 'Not seen on your website', uncertain: 'Not known for your website' };

export const GROUP_LABELS: Record<OpportunityGroup, string> = { content: 'Content', positioning: 'Positioning', technical: 'Technical', differentiation: 'Where you stand apart' };
export const BASIS_LABELS: Record<CompetitorOpportunity['basis'], string> = {
  observed_gap: 'Observed gap', uncertain_gap: 'Possible gap: check your website first', improvement: 'Improvement to an existing page', strength: 'Seen only on your website',
};
export const EFFORT_LABELS = { low: 'Low effort', medium: 'Medium effort', high: 'High effort' } as const;
export const DECISION_LABELS: Record<DecisionFilter, string> = { open: 'Open', task_created: 'In the Action Plan', dismissed: 'Dismissed', past: 'No longer detected' };

export function decisionOf(item: CompetitorOpportunity): DecisionFilter {
  if (item.status !== 'open') return item.status;
  return item.detected ? 'open' : 'past';
}

export const KEYWORD_KIND_LABELS = { service: 'Service', service_location: 'Service and location', question: 'Question', topic: 'Related topic' } as const;

export const CHANGE_LABELS: Record<string, string> = {
  title: 'Page title', description: 'Meta description', heading: 'Main heading', positioning: 'Homepage message', sections: 'Section headings', structured_data: 'Structured data',
  structure: 'Page length', new_page: 'New page', new_service_topic: 'New service page', sitemap_added: 'Added to the sitemap', sitemap_removed: 'No longer in the sitemap',
  page_unavailable: 'Page not available',
};
export const changeLabel = (change: Pick<CompetitorChange, 'kind'>) => CHANGE_LABELS[change.kind] ?? 'Change';

export function technicalText(cell: TechnicalCell): string {
  if (cell === null) return '—';
  return 'text' in cell ? cell.text : `${cell.met} of ${cell.of}`;
}

/** Why a comparison between two readings of one website says what it says. */
export function comparisonText(comparison: { comparable: boolean; reason: string | null; compared: number; not_reassessed: number; newly_inspected: number } | null): string {
  if (!comparison || comparison.reason === 'first_analysis') return 'First reading: nothing to compare with.';
  if (!comparison.comparable) return 'Not compared: Asimply reads pages differently since the earlier reading.';
  const parts = [`${comparison.compared} page${comparison.compared === 1 ? '' : 's'} compared`];
  if (comparison.not_reassessed > 0) parts.push(`${comparison.not_reassessed} not read this time (not reassessed, not reported as removed)`);
  if (comparison.newly_inspected > 0) parts.push(`${comparison.newly_inspected} read for the first time`);
  return `${parts.join(' · ')}.`;
}
