// Deterministic investigation steps for a detected change (monitor-v1). They depend only on the metric, the direction,
// the scope and which evidence exists; they suggest what to check and never name a cause.
import type { Detection } from './evaluate.ts';

type Investigation = Record<string, unknown>;
const count = (value: unknown) => (Array.isArray(value) ? value.length : 0);

export function investigationSteps(detection: Detection, investigation: Investigation): string[] {
  const steps: string[] = [];
  const decline = detection.direction === 'decline';
  // The pages a person checks: a query is not a page, so its landing pages are meant.
  const pages = detection.scope === 'site' ? 'the most affected pages' : detection.scope === 'page' ? 'this page' : 'the pages that appear for this query';
  const queries = detection.scope === 'query' ? 'this query' : detection.scope === 'page' ? 'the queries it appears for' : 'the queries they appear for';
  if (count(investigation.website_changes) > 0) {
    steps.push('Review the website changes Asimply recorded in this period and check whether their timing matches the change.');
  }
  if (detection.scope === 'site' && (count(investigation.pages) > 0 || count(investigation.queries) > 0)) {
    steps.push(`Start with the pages and queries that ${decline ? 'lost' : 'gained'} the most: they show where the change is concentrated.`);
  }
  if (detection.scope === 'site' && count(investigation.devices) > 0) {
    steps.push('Compare devices and countries: a change limited to one of them points to a narrower cause than a site-wide one.');
  }
  if (detection.metric === 'impressions' || detection.metric === 'position') {
    steps.push(decline
      ? `Inspect ${pages} with Google URL Inspection to confirm ${detection.scope === 'page' ? 'it is' : 'they are'} indexed and fetchable.`
      : 'Note which pages and queries gained visibility, so the content behind them can be maintained.');
  }
  if (detection.metric === 'ctr') {
    steps.push(decline
      ? `Check the SEO title and meta description of ${pages} against ${queries}.`
      : 'Note which titles and descriptions now earn more clicks per impression.');
  }
  if (detection.metric === 'clicks' && decline) {
    steps.push('Check whether impressions fell too (less visibility) or only clicks (fewer people choosing the result).');
  }
  if (count(investigation.findings) > 0) steps.push('Review the Website Audit findings on the affected pages.');
  steps.push(detection.persistence === 'sustained_28_days'
    ? 'The change also holds over 28 days: treat it as ongoing until the next synchronizations show otherwise.'
    : 'Wait for the next synchronizations: one week of change can still reverse. The alert clears itself when the rule no longer fires.');
  return steps.slice(0, 6);
}
