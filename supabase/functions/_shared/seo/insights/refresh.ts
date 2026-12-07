// Loads everything one insight generation needs, runs the engine and stores the result atomically.
// The period is the 28 days ending at the last final web date with query rows, compared with the 28 days before.
import { addDays } from '../sync/plan.ts';
import { generateInsights, type InsightPayload } from './engine.ts';
import { auditInputsSchema, type BusinessContext, type Period, searchInputsSchema } from './inputs.ts';

export const PERIOD_DAYS = 28;

export type InsightsStore = {
  loadProject(projectId: string): Promise<{ domain: string; name: string } | null>;
  loadBusiness(projectId: string): Promise<BusinessContext | null>;
  /** The last web date whose query rows were fetched as final data, or null. */
  lastFinalWebDate(projectId: string): Promise<string | null>;
  auditInputs(projectId: string): Promise<unknown>;
  searchInputs(projectId: string, period: Period): Promise<unknown>;
  savedKeywords(projectId: string): Promise<string[]>;
  /** The project's saved threshold overrides ({} when none). */
  thresholdOverrides(projectId: string): Promise<unknown>;
  store(projectId: string, payload: InsightPayload): Promise<unknown>;
};

export class InsightsError extends Error {
  constructor(readonly code: 'PROJECT_NOT_FOUND' | 'INVALID_INPUTS', message: string) {
    super(message);
    this.name = 'InsightsError';
  }
}

export function insightPeriod(lastFinal: string): Period {
  const start = addDays(lastFinal, -(PERIOD_DAYS - 1));
  return { start, end: lastFinal, compareStart: addDays(start, -PERIOD_DAYS), compareEnd: addDays(start, -1) };
}

function parse<T>(schema: { safeParse: (value: unknown) => { success: true; data: T } | { success: false } }, value: unknown, what: string): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new InsightsError('INVALID_INPUTS', `The ${what} inputs were not in the expected shape.`);
  return parsed.data;
}

export async function refreshInsights(store: InsightsStore, projectId: string) {
  const project = await store.loadProject(projectId);
  if (!project) throw new InsightsError('PROJECT_NOT_FOUND', 'The project does not exist.');
  const [business, lastFinal, auditRaw, savedKeywords, thresholdOverrides] = await Promise.all([
    store.loadBusiness(projectId), store.lastFinalWebDate(projectId), store.auditInputs(projectId), store.savedKeywords(projectId),
    store.thresholdOverrides(projectId),
  ]);
  const period = lastFinal ? insightPeriod(lastFinal) : null;
  const search = period ? parse(searchInputsSchema, await store.searchInputs(projectId, period), 'Search Console') : null;
  const payload = await generateInsights({
    projectDomain: project.domain, projectName: project.name, business, audit: parse(auditInputsSchema, auditRaw, 'audit'),
    search, period, savedKeywords, thresholdOverrides,
  });
  await store.store(projectId, payload);
  return { recommendations: payload.recommendations.length, candidates: payload.candidates.length, intents: payload.intents.length,
    searchConsoleIncluded: payload.search_console_included };
}
