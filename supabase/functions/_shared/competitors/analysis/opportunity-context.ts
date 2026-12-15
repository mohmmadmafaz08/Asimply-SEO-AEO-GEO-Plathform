import type { Level, OwnCoverage, Site, SitePage, Topic } from './types.ts';

export type RuleContext = { own: Site; competitors: Site[]; topics: Topic[]; coverage: OwnCoverage; offerings: string[]; locations: string[]; audience: string };

export const SAMPLE_LIMIT = 'Based on a small sample of public pages. A competitor having a page does not show that it brings visits or customers.';

export const lower = (level: Level, when: boolean): Level => (!when ? level : level === 'high' ? 'medium' : 'low');
export const basisFor = (coverage: OwnCoverage) => (coverage.level === 'complete' ? 'observed_gap' as const : 'uncertain_gap' as const);
export const homepage = (site: Site): SitePage | undefined => site.pages.find((page) => page.kind === 'homepage');
export const samplePages = (site: Site): SitePage[] => site.pages.filter((page) => page.source === 'sample');
export const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
