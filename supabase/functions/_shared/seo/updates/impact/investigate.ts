// The investigation (impact-v1, pure): deterministic evidence items about one assessed update, in five categories.
// Each item states what kind of statement it is:
// * observed: a measured or recorded fact (Search Console, Website Audit, URL Inspection, Asimply's own change log);
// * supported: a fact that coincides with the measured impact (for example a new audit finding on a page that lost clicks);
// * possible: a hypothesis the data is consistent with, worded as one, with how to check it;
// * insufficient: something that matters but that Asimply has no data on.
// Nothing here attributes a cause. Competitors, backlinks, penalties and ranking factors are never asserted.
import type { MarkedContributor, ImpactEvidence } from './evidence.ts';
import type { Outcome } from './assess.ts';
import type { UpdateRef } from './windows.ts';

export type Level = 'observed' | 'supported' | 'possible' | 'insufficient';
export type Category = 'technical' | 'indexing' | 'website_change' | 'content_intent' | 'external_demand';
export type InvestigationItem = { key: string; category: Category; level: Level; title: string; detail: string; source: string;
  relevance: string; limitations: string; pages?: { page: string | null; page_key: string | null }[] };

export type Seasonality = { available: boolean; clicks_relative: number | null; impressions_relative: number | null;
  baseline: { start: string; end: string }; post: { start: string; end: string } } | null;
export type Overlap = { id: string; kind: string; title: string; during: string[] };

type Input = { update: UpdateRef; outcome: Outcome; evidence: ImpactEvidence; pages: MarkedContributor[]; seasonality: Seasonality;
  overlaps: Overlap[]; changeRatio: number };

const pct = (value: number | null) => (value === null ? 'n/a' : `${value > 0 ? '+' : ''}${Math.round(value * 1000) / 10}%`);
const directional = (outcome: Outcome) => outcome === 'decline' || outcome === 'improvement' || outcome === 'mixed';

function technical(input: Input): InvestigationItem[] {
  const findings = input.evidence.new_findings;
  const audit = input.evidence.audit;
  if (findings === null) {
    return [{ key: 'audit-comparison', category: 'technical', level: 'insufficient', title: 'No audit before and after the rollout to compare',
      detail: audit.latest ? `The latest Website Audit (${audit.latest.finished_at?.slice(0, 10) ?? 'date unknown'}) has no earlier audit from before ${input.update.start_date} to compare with.`
        : 'This project has no completed Website Audit.',
      source: 'Website Audit', relevance: 'Technical problems introduced around the rollout can only be found by comparing audits.',
      limitations: 'Run a Website Audit now; future updates can then be compared with it.' }];
  }
  if (findings.length === 0) {
    return [{ key: 'audit-new-findings', category: 'technical', level: 'observed', title: 'No new audit findings since before the rollout',
      detail: `The audit of ${audit.latest?.finished_at?.slice(0, 10)} has no finding that the audit of ${audit.before?.finished_at?.slice(0, 10)} did not have.`,
      source: 'Website Audit', relevance: 'Makes a new on-site technical problem less likely, within what the audit checks.',
      limitations: 'The audit covers the pages it crawled and the rules it applies; it does not see every page or every problem.' }];
  }
  const onDeclining = findings.filter((finding) => finding.on_declining_page);
  const items: InvestigationItem[] = [];
  if (onDeclining.length > 0) {
    items.push({ key: 'audit-findings-declining', category: 'technical', level: 'supported',
      title: `${onDeclining.length} new audit finding${onDeclining.length === 1 ? '' : 's'} on pages that lost clicks`,
      detail: onDeclining.slice(0, 5).map((finding) => `${finding.title} (${finding.severity}) on ${finding.page ?? 'a page'}`).join('; '),
      source: `Website Audit ${audit.latest?.finished_at?.slice(0, 10)} compared with ${audit.before?.finished_at?.slice(0, 10)}`,
      relevance: 'These problems appeared after the earlier audit and are on pages whose clicks fell; fixing them is worth checking first.',
      limitations: 'Appearing at the same time does not show that a finding changed the page\'s search performance.',
      pages: onDeclining.slice(0, 5).map((finding) => ({ page: finding.page, page_key: finding.page_key })) });
  }
  const others = findings.length - onDeclining.length;
  if (others > 0) {
    items.push({ key: 'audit-findings-other', category: 'technical', level: 'observed', title: `${others} other new audit finding${others === 1 ? '' : 's'}`,
      detail: findings.filter((finding) => !finding.on_declining_page).slice(0, 5).map((finding) => `${finding.title} (${finding.severity})`).join('; '),
      source: 'Website Audit', relevance: 'New since the audit before the rollout, on pages without a material click decline.',
      limitations: 'Not linked to the measured change.' });
  }
  return items;
}

function indexing(input: Input): InvestigationItem[] {
  const declining = input.pages.filter((page) => page.side === 'decline' && page.material);
  const inspections = input.evidence.inspections;
  if (declining.length === 0) return [];
  if (inspections.length === 0) {
    return [{ key: 'inspection-none', category: 'indexing', level: 'insufficient', title: 'No URL Inspection results for the pages that lost clicks',
      detail: 'Google URL Inspection has not been run for these pages in Asimply.', source: 'Google URL Inspection',
      relevance: 'An indexing or canonical problem on these pages would show there.', limitations: 'Inspect the pages from the Pages view.',
      pages: declining.slice(0, 5).map((page) => ({ page: page.label, page_key: page.page_key })) }];
  }
  const problems = inspections.filter((row) => row.verdict !== 'PASS' || row.canonical_match === false);
  if (problems.length > 0) {
    return [{ key: 'inspection-problems', category: 'indexing', level: 'supported',
      title: `${problems.length} page${problems.length === 1 ? '' : 's'} that lost clicks ${problems.length === 1 ? 'is' : 'are'} not indexed as expected`,
      detail: problems.slice(0, 5).map((row) => `${row.page ?? 'A page'}: ${row.coverage_state ?? row.verdict ?? 'unknown'}${row.canonical_match === false ? ' (Google chose another canonical)' : ''}`).join('; '),
      source: 'Google URL Inspection', relevance: 'A page Google does not index, or indexes under another address, cannot keep its clicks.',
      limitations: 'Only the latest inspection of each page is stored; it may have been made before or after the rollout.',
      pages: problems.slice(0, 5).map((row) => ({ page: row.page, page_key: row.page_key })) }];
  }
  return [{ key: 'inspection-ok', category: 'indexing', level: 'observed', title: 'Inspected pages that lost clicks are indexed',
    detail: `${inspections.length} inspected page${inspections.length === 1 ? '' : 's'}: indexed, canonical as declared.`, source: 'Google URL Inspection',
    relevance: 'Makes an indexing problem on these pages less likely.', limitations: 'Only the latest inspection of each page is stored.' }];
}

function websiteChanges(input: Input): InvestigationItem[] {
  const changes = input.evidence.website_changes;
  if (changes.length === 0) {
    return [{ key: 'changes-none', category: 'website_change', level: 'observed', title: 'No website changes applied through Asimply in this period',
      detail: 'Asimply applied or rolled back no change between a week before the baseline and the end of the post-update window.',
      source: 'Action Plan history', relevance: 'Changes made through Asimply are ruled out.',
      limitations: 'Changes made outside Asimply (CMS edits, theme or plugin updates, hosting) are not recorded.' }];
  }
  return [{ key: 'changes-applied', category: 'website_change', level: 'observed',
    title: `${changes.length} website change${changes.length === 1 ? '' : 's'} applied through Asimply in this period`,
    detail: changes.slice(0, 5).map((row) => `${row.event === 'rolled_back' ? 'Rolled back' : 'Applied'} "${row.title}" on ${row.at?.slice(0, 10)}${row.page ? ` (${row.page})` : ''}`).join('; '),
    source: 'Action Plan history', relevance: 'Changes near the rollout are worth reviewing alongside the update.',
    limitations: 'Timing alone does not show that a change had an effect. Changes made outside Asimply are not recorded.',
    pages: changes.filter((row) => row.page_key).slice(0, 5).map((row) => ({ page: row.page, page_key: row.page_key })) }];
}

function contentIntent(input: Input): InvestigationItem[] {
  const items: InvestigationItem[] = [];
  const landing = input.evidence.landing_changes;
  if (landing.length > 0) {
    items.push({ key: 'landing-changes', category: 'content_intent', level: 'observed',
      title: `Google showed a different page for ${landing.length} main quer${landing.length === 1 ? 'y' : 'ies'}`,
      detail: landing.slice(0, 5).map((row) => `"${row.query}": ${row.before.page ?? '?'} before, ${row.after.page ?? '?'} after`).join('; '),
      source: 'Google Search Console (query and page)', relevance: 'A change of landing page may indicate that Google now judges another page a better match for the query; worth checking which page should answer it.',
      limitations: 'Measured on the page with the most clicks per query in each window; queries with few clicks are not compared.' });
  }
  const declining = input.pages.filter((page) => page.side === 'decline' && page.material);
  const totalLoss = input.pages.filter((page) => page.side === 'decline').reduce((sum, page) => sum + Math.max(0, -(page.clicks_change ?? 0)), 0);
  const topLoss = declining.slice(0, 3).reduce((sum, page) => sum + Math.max(0, -(page.clicks_change ?? 0)), 0);
  if (input.outcome !== 'improvement' && declining.length > 0 && totalLoss > 0 && topLoss / totalLoss >= 0.6) {
    items.push({ key: 'concentrated-decline', category: 'content_intent', level: 'possible',
      title: 'The click loss is concentrated on a few pages',
      detail: `${declining.slice(0, 3).map((page) => page.label).join(', ')} account for ${Math.round((topLoss / totalLoss) * 100)}% of the clicks lost by the listed pages.`,
      source: 'Google Search Console (pages)', relevance: 'A concentrated decline could mean these pages answer their main queries less well than other results; reviewing them against those queries is a way to check.',
      limitations: 'A hypothesis to check, not a finding: the data shows where clicks fell, not why.',
      pages: declining.slice(0, 3).map((page) => ({ page: page.label, page_key: page.page_key })) });
  }
  return items;
}

function externalDemand(input: Input): InvestigationItem[] {
  const items: InvestigationItem[] = [];
  const breadth = input.evidence.breadth;
  if (breadth && breadth.queries >= 20 && input.outcome === 'decline' && breadth.down / breadth.queries >= 0.5) {
    items.push({ key: 'broad-impression-decline', category: 'external_demand', level: 'possible',
      title: `Impressions fell for ${breadth.down} of ${breadth.queries} queries`,
      detail: 'The decline is spread over most queries rather than a few pages.', source: 'Google Search Console (queries)',
      relevance: 'A broad decline may reflect lower search demand or changes across many results; this data cannot separate the two.',
      limitations: 'Asimply has no search volume data, so demand cannot be measured directly.' });
  }
  const season = input.seasonality;
  if (!season || !season.available) {
    items.push({ key: 'seasonality-unknown', category: 'external_demand', level: 'insufficient', title: 'Seasonality cannot be checked',
      detail: 'Search Console data for the same weeks a year earlier is not available for this project.', source: 'Google Search Console',
      relevance: 'A seasonal pattern can look like an update effect.', limitations: 'Search Console keeps about 16 months of data.' });
  } else {
    const similar = season.clicks_relative !== null && Math.abs(season.clicks_relative) >= input.changeRatio;
    items.push({ key: 'seasonality', category: 'external_demand', level: similar ? 'supported' : 'observed',
      title: similar ? 'A similar change happened in the same weeks a year earlier' : 'No similar change in the same weeks a year earlier',
      detail: `Same weeks a year earlier (${season.baseline.start} to ${season.post.end}): clicks ${pct(season.clicks_relative)}, impressions ${pct(season.impressions_relative)}.`,
      source: 'Google Search Console', relevance: similar ? 'Part of the change may be seasonal.' : 'A purely seasonal explanation is less likely.',
      limitations: 'One earlier year is a single comparison; demand can shift between years.' });
  }
  items.push({ key: 'not-measured', category: 'external_demand', level: 'insufficient', title: 'Competitors, backlinks and manual actions are not measured',
    detail: 'Asimply has no competitor, backlink or manual-action data. Check Manual actions and Security issues in Search Console directly.',
    source: 'Not available', relevance: 'These can affect search performance; nothing is assumed about them.', limitations: 'No claim is made either way.' });
  return items;
}

function context(input: Input): InvestigationItem[] {
  const items: InvestigationItem[] = [];
  if (directional(input.outcome)) {
    items.push({ key: 'update-timing', category: 'external_demand', level: 'possible', title: `The change coincides with the ${input.update.title}`,
      detail: 'The compared windows sit immediately before and after the official rollout period.', source: 'Google Search Status Dashboard',
      relevance: 'The change may be related to this update.', limitations: 'Timing alone does not confirm a relation; Google does not report per-site effects.' });
  }
  const touching = input.overlaps.filter((overlap) => overlap.during.length > 0);
  if (touching.length > 0) {
    items.push({ key: 'overlapping-updates', category: 'external_demand', level: 'observed',
      title: `${touching.length} other official update${touching.length === 1 ? '' : 's'} overlap${touching.length === 1 ? 's' : ''} the compared period`,
      detail: touching.map((overlap) => `${overlap.title} (during ${overlap.during.join(', ')})`).join('; '), source: 'Google Search Status Dashboard',
      relevance: 'Effects of overlapping updates cannot be separated.', limitations: 'The assessment covers the combined period.' });
  }
  return items;
}

export function investigate(input: Input): InvestigationItem[] {
  return [...context(input), ...technical(input), ...indexing(input), ...websiteChanges(input), ...contentIntent(input), ...externalDemand(input)];
}
