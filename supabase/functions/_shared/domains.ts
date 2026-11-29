export function normalizeWebsiteDomain(rawDomain: string): string {
  const trimmed = rawDomain.trim().toLowerCase();
  if (!trimmed) throw new Error('Website domain is missing');

  let hostname = trimmed;
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      hostname = new URL(trimmed).hostname.toLowerCase();
    } catch {
      throw new Error('Invalid website domain');
    }
  }
  hostname = hostname.replace(/^\[/, '').replace(/\]$/, '').replace(/\.$/, '');
  if (hostname.includes(':') || hostname.includes('/') || hostname.includes('@')) {
    throw new Error('Invalid website domain');
  }

  if (hostname.length > 253 || hostname.startsWith('.') || hostname.endsWith('.')) {
    throw new Error('Invalid website domain');
  }
  const labels = hostname.split('.');
  if (labels.length < 2) {
    throw new Error('A public website domain is required');
  }
  if (labels.some((label) =>
    !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)
  )) {
    throw new Error('Invalid website domain');
  }
  return hostname;
}
