// Versions of the site rules (M4.5c and its follow-up). The engine refuses to emit a finding whose
// version differs from this catalog, and the run's rule manifest is built from it, so a comparison of
// two runs knows exactly which rule versions each run executed.

export const SITE_RULE_VERSIONS: Readonly<Record<string, number>> = {
  'metadata.title.duplicate': 1,
  'metadata.description.duplicate': 1,
  'content.duplicate': 1,
  'content.near_duplicate': 2,
  'links.internal.broken': 1,
  'links.internal.redirects_to_broken': 1,
  'links.internal.redirected': 1,
  'links.internal.to_unavailable_page': 1,
  'indexability.blocked_by_robots_but_linked': 1,
  'canonical.points_to_non_200': 2,
  'international.hreflang_invalid': 1,
  'international.hreflang_target_unavailable': 2,
  'international.hreflang_missing_return_link': 1,
  'links.orphan_in_sitemap': 2,
};
