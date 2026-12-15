import { projectPath } from '@/src/features/workspace/sections';

// Competitors URL state: the area is a path segment, the open competitor and the filters are search parameters.

export const COMPETITOR_TABS = [
  { id: 'overview', label: 'Overview' },
  { id: 'list', label: 'Competitors' },
  { id: 'comparison', label: 'Comparison' },
  { id: 'opportunities', label: 'Opportunities' },
  { id: 'changes', label: 'Changes' },
] as const;
export type CompetitorTabId = (typeof COMPETITOR_TABS)[number]['id'];
export const isCompetitorTab = (value: string | undefined): value is CompetitorTabId => COMPETITOR_TABS.some((tab) => tab.id === value);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const COMPARE_VIEWS = ['topics', 'positioning', 'questions', 'technical'] as const;
export type CompareView = (typeof COMPARE_VIEWS)[number];
export const OPPORTUNITY_VIEWS = ['plan', 'keywords', 'strategist'] as const;
export type OpportunityView = (typeof OPPORTUNITY_VIEWS)[number];
export const DECISIONS = ['open', 'task_created', 'dismissed', 'past'] as const;
export type DecisionFilter = (typeof DECISIONS)[number];

export type CompetitorSearch = {
  /** The competitor whose details are open. */
  site: string | null;
  /** Competitors included in the comparison; empty means all. */
  with: string[];
  compare: CompareView;
  view: OpportunityView;
  decision: DecisionFilter;
  /** Changes of one competitor only. */
  from: string | null;
  show: 'new' | 'all';
};

const oneOf = <T extends string>(value: string | null, options: readonly T[]): T => options.find((option) => option === value) ?? options[0];
const id = (value: string | null) => (value && UUID.test(value) ? value : null);

export function parseCompetitorSearch(params: URLSearchParams): CompetitorSearch {
  return {
    site: id(params.get('site')), with: (params.get('with') ?? '').split(',').filter((value) => UUID.test(value)).slice(0, 5),
    compare: oneOf(params.get('compare'), COMPARE_VIEWS), view: oneOf(params.get('view'), OPPORTUNITY_VIEWS), decision: oneOf(params.get('decision'), DECISIONS),
    from: id(params.get('from')), show: oneOf(params.get('show'), ['new', 'all']),
  };
}

export type CompetitorSearchChange = Partial<{ [K in keyof CompetitorSearch]: CompetitorSearch[K] | null }>;
const DEFAULTS: Record<string, string> = { compare: 'topics', view: 'plan', decision: 'open', show: 'new' };

/** Writes a change to the URL; defaults and empty values are left out. */
export function applyCompetitorChange(params: URLSearchParams, change: CompetitorSearchChange): URLSearchParams {
  const next = new URLSearchParams(params);
  for (const [name, value] of Object.entries(change)) {
    const text = Array.isArray(value) ? value.join(',') : value;
    if (!text || text === DEFAULTS[name]) next.delete(name);
    else next.set(name, text);
  }
  return next;
}

export function competitorPath(projectId: string, tab: CompetitorTabId = 'overview', search: CompetitorSearchChange = {}): string {
  const base = projectPath(projectId, 'competitors');
  const query = applyCompetitorChange(new URLSearchParams(), search).toString();
  return `${tab === 'overview' ? base : `${base}/${tab}`}${query ? `?${query}` : ''}`;
}
