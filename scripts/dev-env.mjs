// Shared checks for the development scripts (`npm run dev`, `npm run dev:backend`, `npm run dev:hosted`).
// Nothing here writes to a database: migrations are read from the local stack only, and backends are probed by
// calling read-only audit RPCs with the public key (a missing function answers 404; an existing one 401 or 200).

const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost']);

/** Read-only M4 RPCs the Website Audit needs, with their parameter names (PostgREST matches on names). */
export const REQUIRED_RPCS = {
  audit_run_overview: ['p_project_id', 'p_run_id'],
  audit_findings: ['p_project_id', 'p_run_id', 'p_filters', 'p_sort', 'p_cursor', 'p_limit'],
  audit_finding: ['p_project_id', 'p_run_id', 'p_finding_id'],
  audit_finding_facets: ['p_project_id', 'p_run_id', 'p_filters'],
  audit_finding_pages: ['p_project_id', 'p_run_id', 'p_finding_id', 'p_filters', 'p_cursor', 'p_limit'],
  audit_pages: ['p_project_id', 'p_run_id', 'p_filters', 'p_sort', 'p_cursor', 'p_limit'],
  audit_page: ['p_project_id', 'p_run_id', 'p_page_id'],
  audit_page_inlinks: ['p_project_id', 'p_run_id', 'p_page_id', 'p_cursor', 'p_limit'],
  audit_link_targets: ['p_project_id', 'p_run_id', 'p_filters', 'p_sort', 'p_cursor', 'p_limit'],
  audit_link_target: ['p_project_id', 'p_run_id', 'p_check_id'],
  audit_link_referrers: ['p_project_id', 'p_run_id', 'p_check_id', 'p_cursor', 'p_limit'],
  audit_history: ['p_project_id', 'p_filters', 'p_cursor', 'p_limit'],
  audit_compare: ['p_project_id', 'p_base_run_id', 'p_run_id', 'p_filters', 'p_cursor', 'p_limit', 'p_sort'],
};

/**
 * Parses `supabase status -o env` output into a record.
 * @param {string} text
 * @returns {Record<string, string>}
 */
export function parseStatusEnv(text) {
  /** @type {Record<string, string>} */
  const values = {};
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(/^([A-Z_]+)="?([^"]*)"?$/);
    if (match) values[match[1]] = match[2];
  }
  return values;
}

export function isLocalUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' && LOCAL_HOSTS.has(url.hostname);
  } catch {
    return false;
  }
}

/** The Clerk frontend API domain encoded in a publishable key (`pk_test_<base64("domain$")>`), or null. */
export function clerkDomain(publishableKey) {
  const encoded = publishableKey?.match(/^pk_(?:test|live)_([A-Za-z0-9+/=_-]+)$/)?.[1];
  if (!encoded) return null;
  const decoded = Buffer.from(encoded, 'base64').toString('utf8');
  return /^[a-z0-9.-]+\$$/i.test(decoded) ? decoded.slice(0, -1) : null;
}

/** The Clerk domain the local stack trusts (`[auth.third_party.clerk] domain` in supabase/config.toml). */
export function configuredClerkDomain(configToml) {
  const section = configToml.split(/^\[auth\.third_party\.clerk\]\s*$/m)[1]?.split(/^\[/m)[0] ?? '';
  return section.match(/^domain\s*=\s*"([^"]+)"/m)?.[1] ?? null;
}

/** Migration files (`<version>_<name>.sql`) whose version is not applied, in file order. */
export function missingMigrations(files, appliedVersions) {
  const applied = new Set(appliedVersions.map(String));
  return files.filter((file) => /^\d+_.+\.sql$/.test(file)).sort()
    .filter((file) => !applied.has(file.split('_')[0]));
}

/** Names of REQUIRED_RPCS the backend's API does not know. Throws when the API cannot be reached. */
export async function missingRpcs(apiUrl, publicKey, fetchImpl = fetch) {
  const missing = [];
  for (const [name, params] of Object.entries(REQUIRED_RPCS)) {
    const response = await fetchImpl(`${apiUrl}/rest/v1/rpc/${name}`, {
      method: 'POST',
      headers: { apikey: publicKey, 'content-type': 'application/json' },
      body: JSON.stringify(Object.fromEntries(params.map((param) => [param, null]))),
    });
    if (response.status === 404) missing.push(name);
  }
  return missing;
}

export function missingRpcsMessage(target, host, missing) {
  const fix = target === 'local'
    ? 'Apply the repository migrations to the local stack: `supabase migration up` (or `supabase db reset` for a clean database).'
    : 'Its migrations are behind the repository. Applying hosted migrations needs explicit approval; use `npm run dev` (local stack) meanwhile.';
  return [`The ${target} backend (${host}) is missing ${missing.length} database function(s) the app needs:`,
    `  ${missing.join(', ')}`, fix].join('\n');
}

/** Environment for `supabase functions serve` on the local stack. Base values (secrets) come from the user's file. */
export function functionsEnv(base, { apiUrl, clerk }) {
  if (!isLocalUrl(apiUrl)) throw new Error('Edge Functions are served only against a local stack.');
  // SUPABASE_* comes from the local stack itself; a copied hosted value would mix backends.
  const own = Object.fromEntries(Object.entries(base).filter(([key]) => !key.startsWith('SUPABASE_')));
  return {
    ...own,
    INNGEST_DEV: '1',
    INNGEST_BASE_URL: 'http://host.docker.internal:8288',
    INNGEST_SERVE_ORIGIN: apiUrl,
    INNGEST_EVENT_KEY: base.INNGEST_EVENT_KEY || 'local',
    CLERK_JWKS_URL: `https://${clerk}/.well-known/jwks.json`,
    CLERK_JWT_ISSUER: `https://${clerk}`,
    ANALYSIS_SITE_SCOPE: 'local',
  };
}
