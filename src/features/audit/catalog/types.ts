/**
 * How strongly a website finding is supported (M4.7 decision 2), before attribution is considered:
 * - confirmed: verified by repeated or our own requests (a broken link seen twice, an error status of the page);
 * - observed: a deterministic reading of what the page or site returned (a missing title, noindex in a sitemap);
 * - advisory: a threshold or similarity heuristic (title length, thin content, near duplicates, orphan candidates).
 */
export type EvidenceLevel = 'confirmed' | 'observed' | 'advisory';

export type RuleEntry = {
  name: string;
  whyItMatters: string;
  level: EvidenceLevel;
  /** Confirmed only when the stored evidence records at least this many matching observations. */
  needsObservations?: number;
};
