// Matching Search Console properties to an Asimply project's verified website, conservatively.
//   exact    a Domain property for the site's domain or a parent domain, or a URL-prefix property for the same
//            host and protocol with path "/"
//   partial  a URL-prefix property for the same host but another protocol or a sub-path (covers only part of the site)
//   none     another site; never selectable
// Properties the Google account has not verified (siteUnverifiedUser) are never selectable.

export type PropertyMatch = 'exact' | 'partial' | 'none';
export type PropertyType = 'domain' | 'url_prefix';
export type PermissionLevel = 'siteOwner' | 'siteFullUser' | 'siteRestrictedUser';

export type EvaluatedProperty = {
  siteUrl: string;
  type: PropertyType;
  permissionLevel: string;
  match: PropertyMatch;
  selectable: boolean;
  note: string;
};

const SELECTABLE_PERMISSIONS = new Set(['siteOwner', 'siteFullUser', 'siteRestrictedUser']);

function hostOf(value: string): string | null {
  try {
    return new URL(value).hostname.toLowerCase().replace(/\.$/, '');
  } catch {
    return null;
  }
}

export function propertyType(siteUrl: string): PropertyType | null {
  if (/^sc-domain:[a-z0-9.-]{1,253}$/i.test(siteUrl)) return 'domain';
  return /^https?:\/\//i.test(siteUrl) && hostOf(siteUrl) ? 'url_prefix' : null;
}

export function matchProperty(siteUrl: string, projectUrl: string): { match: PropertyMatch; note: string } {
  const projectHost = hostOf(projectUrl);
  const type = propertyType(siteUrl);
  if (!projectHost || !type) return { match: 'none', note: 'Not a recognised Search Console property.' };
  if (type === 'domain') {
    const domain = siteUrl.slice('sc-domain:'.length).toLowerCase().replace(/\.$/, '');
    if (projectHost === domain || projectHost.endsWith(`.${domain}`)) {
      return { match: 'exact', note: 'Domain property covering this website (all protocols and subdomains).' };
    }
    return { match: 'none', note: 'Domain property of another website.' };
  }
  const property = new URL(siteUrl);
  const project = new URL(projectUrl);
  if (property.hostname.toLowerCase() !== projectHost) return { match: 'none', note: 'URL-prefix property of another host.' };
  if (property.protocol !== project.protocol) {
    return { match: 'partial', note: `Covers only ${property.protocol}// addresses; this website uses ${project.protocol}//.` };
  }
  if (property.pathname !== '/') return { match: 'partial', note: `Covers only addresses under ${property.pathname}.` };
  return { match: 'exact', note: 'URL-prefix property for this website.' };
}

/** The URL-prefix property that would match this website exactly (origin and path "/"), for setup guidance. */
export function expectedProperty(projectUrl: string): string | null {
  try {
    return `${new URL(projectUrl).origin}/`;
  } catch {
    return null;
  }
}

export function evaluateProperties(sites: { siteUrl: string; permissionLevel: string }[], projectUrl: string): EvaluatedProperty[] {
  return sites
    .map((site) => {
      const type = propertyType(site.siteUrl);
      const { match, note } = matchProperty(site.siteUrl, projectUrl);
      const verified = SELECTABLE_PERMISSIONS.has(site.permissionLevel);
      return {
        siteUrl: site.siteUrl,
        type: type ?? 'url_prefix',
        permissionLevel: site.permissionLevel,
        match,
        selectable: Boolean(type) && match !== 'none' && verified,
        note: verified ? note : 'The Google account has not verified access to this property.',
      };
    })
    .sort((a, b) => Number(b.selectable) - Number(a.selectable) || (a.match === 'exact' ? -1 : 1) - (b.match === 'exact' ? -1 : 1)
      || a.siteUrl.localeCompare(b.siteUrl));
}
