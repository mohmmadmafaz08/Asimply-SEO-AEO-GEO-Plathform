// Evidence items for the Competitive Strategist (M9): the comparison and its coverage (CM1), each competitor (CS*), the
// topics (TP*), the deterministic opportunities (OP*) and observed changes (CC*). Built from the masked
// public.competitor_ai_evidence document; malformed entries are dropped, never trusted. Competitor text is third-party
// content: it is sanitized here, declared as untrusted in the prompt, and kept aside to detect copying in the answer.
import { z } from 'zod';
import { collectNumbers, type Evidence, type EvidenceItem, type EvidenceValue } from './evidence.ts';
import { cleanInput } from './sanitize.ts';

const text = z.string().nullable().optional().transform((value) => value ?? null);
const lenient = <T extends z.ZodTypeAny>(item: T, max: number) => z.array(z.unknown()).nullable().optional().transform((values) =>
  (values ?? []).flatMap((value) => {
    const parsed = item.safeParse(value);
    return parsed.success ? [parsed.data as z.infer<T>] : [];
  }).slice(0, max));
const quote = z.object({ competitor_id: z.string().nullable(), domain: z.string(), text: z.string(), where: z.string(), url: text });
const cell = z.object({ id: z.string(), state: z.string(), quotes: lenient(quote, 1) });

export const rawCompetitorsSchema = z.object({
  generated_at: z.string(), engine_version: z.string(),
  sites: lenient(z.object({ id: z.string(), domain: z.string(), name: z.string(), own: z.boolean(), relevance: z.string(), crawled_at: text, pages_inspected: z.number() }), 6),
  own_coverage: z.object({ level: z.string(), detail: z.string() }),
  topics: lenient(z.object({ label: z.string(), kind: z.string(), own: cell, competitors: lenient(cell, 5) }), 14),
  positioning: lenient(z.object({ id: z.string(), statements: lenient(quote, 4), value_propositions: lenient(quote, 6), services: lenient(quote, 8),
    audiences: lenient(quote, 3), locations: lenient(z.object({ name: z.string() }), 6) }), 6),
  limitations: lenient(z.string(), 10),
  opportunities: lenient(z.object({ key: z.string(), type: z.string(), basis: z.string(), title: z.string(), opportunity: z.string(), evidence: lenient(quote, 3),
    project_page: text, relevance: z.string(), relevance_reason: z.string(), action: z.string(), priority: z.string(), limitations: z.string() }), 16),
  changes: lenient(z.object({ kind: z.string(), domain: z.string(), summary: z.string(), before: text, after: text, observed_from: text, observed_to: text }), 10),
});
export type RawCompetitors = z.infer<typeof rawCompetitorsSchema>;

/** "lattice-forge.example" is also written "Lattice Forge" or "LatticeForge". */
const brandsOf = (domain: string) => {
  const label = domain.split('.')[0];
  return label.length < 4 ? [] : [label.replace(/-/g, ' '), label.replace(/-/g, '')];
};
const day = (value: string | null) => value?.slice(0, 10) ?? null;

/** Adds the comparison to the project evidence. Returns the subject ref (CM1). */
export function addCompetitorEvidence(evidence: Evidence, raw: RawCompetitors): string {
  const t = cleanInput;
  const items: EvidenceItem[] = [];
  const add = (ref: string, type: EvidenceItem['type'], label: string, asOf: string | null, view: 'comparison' | 'opportunities' | 'changes',
    data: Record<string, EvidenceValue>) => items.push({ ref, type, label, asOf: day(asOf), link: { kind: 'competitors', view }, data });
  const rivals = raw.sites.filter((site) => !site.own);
  const own = raw.positioning.find((entry) => entry.id === 'own');
  const texts = (quotes: { text: string }[]) => quotes.map((entry) => t(entry.text, 200));

  add('CM1', 'competitor_comparison', `Competitor comparison (${rivals.length} competitors)`, raw.generated_at, 'comparison', {
    competitors: rivals.map((site) => t(site.domain, 120)), own_site_coverage: raw.own_coverage.level, coverage_detail: t(raw.own_coverage.detail, 400),
    own_homepage_statements: own ? texts(own.statements) : [], own_services: own ? texts(own.services) : [],
    not_known: 'Competitor traffic, rankings, customers, prices, revenue and market share.' });
  rivals.forEach((site, index) => {
    const seen = raw.positioning.find((entry) => entry.id === site.id);
    add(`CS${index + 1}`, 'competitor_site', `Competitor ${t(site.domain, 120)}: what its public pages say`, site.crawled_at, 'comparison', {
      domain: t(site.domain, 120), relevance_set_by_team: site.relevance, pages_inspected: site.pages_inspected, homepage_statements: seen ? texts(seen.statements) : [],
      homepage_headings: seen ? texts(seen.value_propositions) : [], services_named: seen ? texts(seen.services) : [], audience_phrases: seen ? texts(seen.audiences) : [],
      locations_named: (seen?.locations ?? []).map((entry) => t(entry.name, 80)) });
  });
  const domainOf = new Map(rivals.map((site) => [site.id, t(site.domain, 120)]));
  raw.topics.forEach((topic, index) => add(`TP${index + 1}`, 'competitor_topic', `Topic: ${t(topic.label, 120)}`, raw.generated_at, 'comparison', {
    topic: t(topic.label, 160), kind: topic.kind, own_site: topic.own.state,
    competitors: topic.competitors.map((entry) => `${domainOf.get(entry.id) ?? 'competitor'}: ${entry.state}`) }));
  raw.opportunities.forEach((row, index) => add(`OP${index + 1}`, 'competitor_opportunity', `Opportunity: ${t(row.title, 160)}`, raw.generated_at, 'opportunities', {
    type: row.type, basis: row.basis, title: t(row.title, 200), detail: t(row.opportunity, 500), suggested_action: t(row.action, 500), priority: row.priority,
    relevance: `${row.relevance}: ${t(row.relevance_reason, 300)}`, page: row.project_page ? t(row.project_page, 300) : null, limitations: t(row.limitations, 300),
    observed_on: row.evidence.map((entry) => `${t(entry.domain, 120)} (${t(entry.where, 60)}): ${t(entry.text, 200)}`) }));
  raw.changes.forEach((row, index) => add(`CC${index + 1}`, 'competitor_change', `Change on ${t(row.domain, 120)}: ${t(row.summary, 140)}`, row.observed_to, 'changes', {
    domain: t(row.domain, 120), kind: row.kind, summary: t(row.summary, 200), before: row.before ? t(row.before, 300) : null, after: row.after ? t(row.after, 300) : null,
    seen_between: `${day(row.observed_from) ?? '?'} and ${day(row.observed_to) ?? '?'}` }));

  for (const item of items) {
    evidence.items.push(item);
    evidence.byRef.set(item.ref, item);
    for (const value of Object.values(item.data)) collectNumbers(value, evidence.numbers);
  }
  for (const line of raw.limitations) evidence.limitations.push(t(line, 300));
  const rivalSeen = raw.positioning.filter((entry) => entry.id !== 'own');
  evidence.external = {
    names: rivals.flatMap((site) => [site.domain, site.name, ...brandsOf(site.domain)]).map((name) => name.toLowerCase()),
    /** Slogans and headlines: repeating one whole is copying. */
    slogans: rivalSeen.flatMap((entry) => [...entry.statements, ...entry.value_propositions].map((item) => item.text)),
    texts: [...rivalSeen.flatMap((entry) => [...entry.statements, ...entry.value_propositions, ...entry.services, ...entry.audiences].map((item) => item.text)),
      ...raw.opportunities.flatMap((row) => row.evidence.filter((entry) => entry.competitor_id !== null).map((entry) => entry.text)),
      ...raw.changes.flatMap((row) => [row.before, row.after].filter((value): value is string => value !== null))],
  };
  evidence.asOf = [evidence.asOf, raw.generated_at].filter((value): value is string => Boolean(value)).sort().at(-1) ?? null;
  return 'CM1';
}
