// Deterministic, versioned opportunities. Each one starts from something read on a competitor's public page, is tied to
// the project's own business context, and says what was and was not seen. A competitor doing something is never treated
// as proof that it works, and low-relevance competitors are left out.
import { positioningRules } from './opportunities-positioning.ts';
import { structureRules } from './opportunities-structure.ts';
import { basisFor, lower, plural, SAMPLE_LIMIT, type RuleContext } from './opportunity-context.ts';
import type { AnalysisInputs, Level, Opportunity, OwnCoverage, QuestionTopic, Quote, Site, Topic } from './types.ts';

const MAX_OPPORTUNITIES = 40;
const MAX_EVIDENCE = 6;
const ORDER: Record<Level, number> = { high: 0, medium: 1, low: 2 };
const EFFORT: Record<Level, number> = { low: 0, medium: 1, high: 2 };

const quotes = (cells: { quotes: Quote[] }[]) => cells.flatMap((cell) => cell.quotes.slice(0, 1)).slice(0, MAX_EVIDENCE);

function relatedService(topic: Topic, rivals: Topic['competitors'], seen: string, context: RuleContext): Opportunity {
  const basis = basisFor(context.coverage);
  return { key: `related:${topic.key}`, type: 'related_service', group: 'content', basis, title: `Decide whether "${topic.label}" belongs on your website`,
    opportunity: `${seen}. It is close to what you do, but it is not in your business context and was not found on your inspected pages.`,
    topic: topic.label, evidence: quotes(rivals), own_evidence: [], project_page: null, page_key: null, relevance: 'medium', relevance_reason: topic.relevance,
    action: 'If you offer this, add it to your business context and describe it on its own page. If you do not, dismiss this opportunity.',
    priority: lower(rivals.length >= 2 ? 'medium' : 'low', basis === 'uncertain_gap'),
    priority_rationale: `${seen}. The topic is related to your offer, but you have not confirmed that you provide it.`, effort: 'high',
    verification: 'Run the analysis again after publishing: the topic should be found on a page of your website.', limitations: SAMPLE_LIMIT, action_types: [] };
}

function serviceRules(topic: Topic, context: RuleContext): Opportunity[] {
  const rivals = topic.competitors.filter((cell) => cell.state === 'dedicated');
  if (rivals.length === 0 || context.coverage.level === 'none' || topic.kind === 'other' || topic.own.state === 'dedicated') return [];
  const seen = `${plural(rivals.length, 'inspected competitor')} ${rivals.length === 1 ? 'has' : 'have'} a page about ${topic.label}`;
  const basis = basisFor(context.coverage);
  const uncertain = basis === 'uncertain_gap';
  if (topic.kind === 'related') return topic.own.state === 'mentioned' ? [] : [relatedService(topic, rivals, seen, context)];
  const weight: Level = rivals.length >= 2 ? 'high' : 'medium';
  const shared = { group: 'content' as const, basis, topic: topic.label, evidence: quotes(rivals), own_evidence: topic.own.quotes, page_key: null,
    relevance: 'high' as const, relevance_reason: topic.relevance, effort: 'high' as const, limitations: SAMPLE_LIMIT, action_types: [] };
  const rationale = `It is one of your listed offerings. ${seen}.${uncertain ? ' Lowered one level because not all of your pages were seen.' : ''}`;
  if (topic.own.state === 'mentioned') {
    return [{ ...shared, key: `weak:${topic.key}`, type: 'weak_topic_coverage', title: `Give ${topic.label} its own page`,
      opportunity: `${seen}. Your inspected pages mention it, but none is clearly about it.`, project_page: topic.own.quotes[0]?.url ?? null,
      action: `Describe ${topic.label} on a page with its own title and main heading, and link to it from the page that mentions it today.`,
      priority: lower(weight, true), priority_rationale: `It is one of your listed offerings. ${seen}. You already mention it, so it ranks below a topic that was not found at all.`,
      verification: `Run the analysis again: ${topic.label} should change from "Mentioned" to "Own page".` }];
  }
  return [{ ...shared, key: `service:${topic.key}`, type: 'missing_service_coverage', project_page: null,
    title: uncertain ? `Check whether you have a page for ${topic.label}` : `Create a page for ${topic.label}`,
    opportunity: `${seen}. ${uncertain ? 'It was not found on the pages of yours that were inspected, but others may exist.' : 'None of your inspected pages names it.'}`,
    action: `${uncertain ? 'First check your website for an existing page. If there is none, publish' : 'Publish'} one page that explains ${topic.label}: who it is for, what is included, how you work and how to start. Use your own facts and wording.`,
    priority: lower(weight, uncertain), priority_rationale: rationale, verification: `Run the analysis again: ${topic.label} should show "Own page" for your website.` }];
}

function questionRules(questions: QuestionTopic[], context: RuleContext): Opportunity[] {
  if (context.coverage.level === 'none') return [];
  const open = questions.filter((item) => item.own !== 'answered');
  const basis = basisFor(context.coverage);
  const uncertain = basis === 'uncertain_gap';
  const evidence = (rows: QuestionTopic[]) => rows.flatMap((item) => item.asked_by.slice(0, 1)).slice(0, MAX_EVIDENCE);
  const limitations = `${SAMPLE_LIMIT} Questions are matched by their words, so an answer phrased differently can be missed.`;
  const out = context.offerings.flatMap((offering): Opportunity[] => {
    const rows = open.filter((item) => item.offering === offering);
    const topic = context.topics.find((item) => item.label === offering);
    if (rows.length === 0 || !topic) return [];
    return [{ key: `questions:${topic.key}`, type: 'missing_questions', group: 'content', basis, title: `Answer customer questions about ${offering}`,
      opportunity: `Competitors answer ${plural(rows.length, 'question')} about ${offering} that ${rows.length === 1 ? 'was' : 'were'} not found on your inspected pages.`, topic: offering,
      evidence: evidence(rows), own_evidence: [], project_page: topic.own.quotes[0]?.url ?? null, page_key: null, relevance: 'high',
      relevance_reason: 'The questions are about an offering listed in your business context.',
      action: 'Choose the questions your customers really ask and answer them in your own words on the matching page. Leave out the ones that do not apply.',
      priority: lower(rows.length >= 3 ? 'high' : 'medium', uncertain), priority_rationale: `${plural(rows.length, 'question')} about one of your own offerings.${uncertain ? ' Lowered one level because not all of your pages were seen.' : ''}`,
      effort: 'medium', verification: 'Run the analysis again: the questions should be found on your website.', limitations, action_types: [] }];
  });
  const decision = open.filter((item) => item.kind === 'decision');
  if (decision.length === 0) return out;
  return [...out, { key: 'decision:questions', type: 'decision_support', group: 'content', basis, title: 'Answer buying questions about price, process and support',
    opportunity: `Competitors answer ${plural(decision.length, 'question')} that people ask before they buy and that ${decision.length === 1 ? 'was' : 'were'} not found on your inspected pages.`, topic: null,
    evidence: evidence(decision), own_evidence: [], project_page: null, page_key: null, relevance: 'medium', relevance_reason: 'These questions concern cost, time, process or support, which matter for most purchases.',
    action: 'Answer the ones you can answer honestly: how you price, how long work takes, what is included and what happens afterwards.',
    priority: lower('medium', uncertain), priority_rationale: 'Helps a customer decide, but does not describe an offering.', effort: 'medium',
    verification: 'Run the analysis again: the questions should be found on your website.', limitations, action_types: [] }];
}

export function buildOpportunities(own: Site, all: Site[], topics: Topic[], questions: QuestionTopic[], inputs: AnalysisInputs, coverage: OwnCoverage): Opportunity[] {
  const competitors = all.filter((site) => site.relevance !== 'low');
  if (competitors.length === 0) return [];
  const ids = new Set<string | null>(competitors.map((site) => site.id));
  const context: RuleContext = { own, competitors, coverage, offerings: inputs.business?.productsServices.slice(0, 12) ?? [], locations: inputs.business?.targetLocations ?? [],
    topics: topics.map((topic) => ({ ...topic, competitors: topic.competitors.filter((cell) => ids.has(cell.id)) })),
    audience: [inputs.business?.targetAudience, inputs.business?.industry].filter(Boolean).join(' ') };
  const asked = questions.map((item) => ({ ...item, asked_by: item.asked_by.filter((entry) => ids.has(entry.competitor_id)) })).filter((item) => item.asked_by.length > 0);
  const found = [...context.topics.flatMap((topic) => serviceRules(topic, context)), ...questionRules(asked, context), ...positioningRules(context), ...structureRules(context)];
  const seen = new Set<string>();
  return found.filter((item) => !seen.has(item.key) && seen.add(item.key))
    .sort((a, b) => ORDER[a.priority] - ORDER[b.priority] || ORDER[a.relevance] - ORDER[b.relevance] || EFFORT[a.effort] - EFFORT[b.effort] || (a.key < b.key ? -1 : 1))
    .slice(0, MAX_OPPORTUNITIES);
}
