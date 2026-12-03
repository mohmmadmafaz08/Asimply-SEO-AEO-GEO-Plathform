import { fingerprintsComparable } from '../html/extract.ts';
import { hammingDistance } from '../html/content.ts';
import { clip } from '../rules/signals.ts';
import {
  byUrl, Coverage, duplicateExclusion, finding, headObserved, memberEvidence, normalizeText, pageGate, type RuleText, sha256Hex,
  shownUrl,
} from './common.ts';
import { type RuleCoverage, SITE_RULE_LIMITS, type SiteFinding, type SitePage } from './types.ts';

// Duplicate titles, descriptions and content. Only complete, comparable observations are compared:
// a missing, capped or unobserved field, a failed or error page, unavailable or truncated content and
// fingerprints of different extractor versions never take part. Pages whose duplicates are expected
// (noindex, or canonicalized to another URL) are left out and counted.

const NEAR_MAX_DISTANCE = 3;
const NEAR_MIN_WORDS = 50;

type Output = { findings: SiteFinding[]; coverage: Record<string, RuleCoverage> };

const TITLE: RuleText = {
  rule_id: 'metadata.title.duplicate', rule_version: 1, category: 'metadata', severity: 'medium', title: 'Pages share the same title',
  recommendation: 'Give each page a title that describes its own content. If the pages are variants of one page, consider a canonical link to the main version instead.',
};
const DESCRIPTION: RuleText = {
  rule_id: 'metadata.description.duplicate', rule_version: 1, category: 'metadata', severity: 'low', title: 'Pages share the same meta description',
  recommendation: 'Write a meta description for each page that summarizes that page. Shared descriptions are common on templates and are not an error in themselves.',
};
const EXACT: RuleText = {
  rule_id: 'content.duplicate', rule_version: 1, category: 'content', severity: 'medium', title: 'Pages have identical main content',
  recommendation: 'If these URLs show the same page, link to one version and point the others to it with a canonical link or a redirect. If they should differ, give each page its own content.',
};
// v2 (M4.5c review): the cluster is described as connected by direct similar pairs, which are listed
// with their total count and whether the list was capped; not every pair of a cluster is similar.
const NEAR: RuleText = {
  rule_id: 'content.near_duplicate', rule_version: 2, category: 'content', severity: 'low', title: 'Pages may have very similar main content',
  recommendation: 'Review whether these pages serve different purposes. If they are variants of one page, consider consolidating them or using a canonical link.',
};

async function metadataDuplicates(pages: SitePage[], field: 'title' | 'meta_description', rule: RuleText): Promise<Output> {
  const coverage = new Coverage();
  const groups = new Map<string, SitePage[]>();
  for (const page of pages) {
    const value = page[field];
    const reason = pageGate(page) ?? (!headObserved(page) ? 'not_observed' : page.truncated_fields.includes(field) ? 'capped'
      : !value || normalizeText(value) === '' ? 'missing' : duplicateExclusion(page));
    if (reason) {
      coverage.skip(reason);
      continue;
    }
    coverage.evaluated();
    const key = normalizeText(value as string);
    groups.set(key, [...(groups.get(key) ?? []), page]);
  }
  const findings: SiteFinding[] = [];
  for (const [key, members] of groups) {
    if (members.length < 2) continue;
    members.sort(byUrl);
    const label = field === 'title' ? 'title' : 'meta description';
    findings.push(finding(rule, {
      subject: `${field === 'title' ? 'title' : 'description'}:${await sha256Hex(key)}`,
      description: `${members.length} crawled pages use the same ${label} ("${clip(members[0][field] as string, 120)}"). Search engines and visitors may find it harder to tell these pages apart.`,
      evidence: { value: clip(members[0][field] as string, 300), pages_total: members.length,
        pages: memberEvidence(members, SITE_RULE_LIMITS.maxEvidenceMembers) },
      page_id: null, page_ids: members.map((page) => page.id),
    }));
  }
  return { findings, coverage: { [rule.rule_id]: coverage.result(findings.length) } };
}

function contentGate(page: SitePage): string | null {
  const gate = pageGate(page);
  if (gate) return gate;
  if (page.signal_status.content !== 'collected' || page.word_count_source !== 'html' || !page.content_hash
    || !page.extractor_version || page.word_count < 1) return 'content_incomplete';
  return duplicateExclusion(page);
}

const fingerprint = (page: SitePage) => ({ extractorVersion: page.extractor_version, contentHash: page.content_hash });

async function contentDuplicates(pages: SitePage[]): Promise<Output> {
  const exactCoverage = new Coverage();
  const nearCoverage = new Coverage();
  const exactGroups: SitePage[][] = [];
  for (const page of [...pages].sort(byUrl)) {
    const reason = contentGate(page);
    if (reason) {
      exactCoverage.skip(reason);
      nearCoverage.skip(reason);
      continue;
    }
    exactCoverage.evaluated();
    const group = exactGroups.find((members) => fingerprintsComparable(fingerprint(members[0]), fingerprint(page))
      && members[0].content_hash === page.content_hash);
    if (group) group.push(page);
    else exactGroups.push([page]);
  }
  const findings: SiteFinding[] = [];
  for (const members of exactGroups.filter((group) => group.length > 1)) {
    findings.push(finding(EXACT, {
      subject: `content:${members[0].extractor_version}:${members[0].content_hash}`,
      description: `${members.length} crawled pages have exactly the same main content (same content fingerprint). This can be intended, for example for URL variants, but search engines may show only one of them.`,
      evidence: { pages_total: members.length, extractor_version: members[0].extractor_version, words: members[0].word_count,
        pages: memberEvidence(members, SITE_RULE_LIMITS.maxEvidenceMembers) },
      page_id: null, page_ids: members.map((page) => page.id),
    }));
  }
  const near = await nearDuplicates(exactGroups, nearCoverage);
  return {
    findings: [...findings, ...near],
    coverage: { [EXACT.rule_id]: exactCoverage.result(findings.length), [NEAR.rule_id]: nearCoverage.result(near.length) },
  };
}

/** Exact groups are compared once, by a representative; a cluster of one exact group is already reported. */
async function nearDuplicates(exactGroups: SitePage[][], coverage: Coverage): Promise<SiteFinding[]> {
  const candidates = exactGroups.filter((group) => {
    const [page] = group;
    const reason = page.simhash === null ? 'no_simhash' : page.word_count < NEAR_MIN_WORDS ? 'too_few_words' : null;
    if (reason) coverage.skip(reason, group.length);
    return reason === null;
  });
  coverage.evaluated(candidates.reduce((sum, group) => sum + group.length, 0));
  const parent = candidates.map((_, index) => index);
  const root = (index: number): number => (parent[index] === index ? index : (parent[index] = root(parent[index])));
  const pairs: Array<{ a: number; b: number; distance: number }> = [];
  for (let a = 0; a < candidates.length; a += 1) {
    for (let b = a + 1; b < candidates.length; b += 1) {
      const [left, right] = [candidates[a][0], candidates[b][0]];
      if (left.extractor_version !== right.extractor_version) continue;
      const distance = hammingDistance(left.simhash, right.simhash);
      if (distance > NEAR_MAX_DISTANCE) continue;
      pairs.push({ a, b, distance });
      parent[root(b)] = root(a);
    }
  }
  const clusters = new Map<number, number[]>();
  candidates.forEach((_, index) => clusters.set(root(index), [...(clusters.get(root(index)) ?? []), index]));
  const findings: SiteFinding[] = [];
  for (const members of clusters.values()) {
    if (members.length < 2) continue;
    const pages = members.flatMap((index) => candidates[index]).sort(byUrl);
    const direct = pairs.filter((pair) => root(pair.a) === root(members[0]))
      .map((pair) => ({ a: shownUrl(candidates[pair.a][0].url), b: shownUrl(candidates[pair.b][0].url), distance: pair.distance }))
      .sort((x, y) => x.a.localeCompare(y.a) || x.b.localeCompare(y.b));
    findings.push(finding(NEAR, {
      subject: `near:${pages[0].extractor_version}:${await sha256Hex(pages.map((page) => page.normalized_url).join('\n'))}`,
      description: `${pages.length} crawled pages are connected by ${direct.length} pair${direct.length === 1 ? '' : 's'} of pages that may have very similar main content (content fingerprints of each listed pair differ in at most ${NEAR_MAX_DISTANCE} of 64 bits). The group is linked through these pairs; not every pair of pages in it is necessarily similar. This is an advisory similarity signal, not proof of duplicate content.`,
      evidence: { heuristic: true, max_distance: NEAR_MAX_DISTANCE, min_words: NEAR_MIN_WORDS, pages_total: pages.length,
        grouping: 'connected_pairs', pairs: direct.slice(0, SITE_RULE_LIMITS.maxEvidenceMembers), pairs_total: direct.length,
        pairs_capped: direct.length > SITE_RULE_LIMITS.maxEvidenceMembers, pages: memberEvidence(pages, SITE_RULE_LIMITS.maxEvidenceMembers) },
      page_id: null, page_ids: pages.map((page) => page.id),
    }));
  }
  return findings;
}

export async function duplicateRules(pages: SitePage[]): Promise<Output> {
  const parts = [
    await metadataDuplicates(pages, 'title', TITLE), await metadataDuplicates(pages, 'meta_description', DESCRIPTION),
    await contentDuplicates(pages),
  ];
  return { findings: parts.flatMap((part) => part.findings), coverage: Object.assign({}, ...parts.map((part) => part.coverage)) };
}
