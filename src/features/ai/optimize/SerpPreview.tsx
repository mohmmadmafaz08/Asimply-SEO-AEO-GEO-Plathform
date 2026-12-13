/** An approximate Google result snippet. Google may rewrite titles and descriptions, so this is a guide, not a promise. */
const TITLE_MAX = 60;
const DESCRIPTION_MAX = 160;

const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);

function displayUrl(url: string): string {
  try {
    const parsed = new URL(url);
    const path = parsed.pathname.split('/').filter(Boolean).join(' › ');
    return path ? `${parsed.hostname} › ${path}` : parsed.hostname;
  } catch {
    return url;
  }
}

/** title or description undefined: not known here, so that line is left out rather than shown as missing. */
export function SerpPreview({ url, title, description, label }: { url: string; title: string | null | undefined; description: string | null | undefined; label: string }) {
  return (
    <figure className="min-w-0 space-y-1 rounded-md border border-line bg-surface p-3">
      <figcaption className="text-xs text-muted">{label}</figcaption>
      <p className="truncate text-xs text-secondary">{displayUrl(url)}</p>
      {title !== undefined && <p className="break-words text-lg text-info">{title ? cut(title, TITLE_MAX) : <em className="text-muted">No title</em>}</p>}
      {description !== undefined && (
        <p className="break-words text-sm text-secondary">
          {description ? cut(description, DESCRIPTION_MAX) : <em className="text-muted">No meta description: Google chooses text from the page.</em>}
        </p>
      )}
    </figure>
  );
}

export function LengthHint({ kind, length }: { kind: string; length: number }) {
  const range = kind === 'seo_title' ? [30, 60] : kind === 'meta_description' ? [120, 160] : null;
  if (!range) return <span className="text-xs text-muted">{length} characters</span>;
  const within = length >= range[0] && length <= range[1];
  return (
    <span className={`text-xs ${within ? 'text-muted' : 'text-medium'}`}>
      {length} characters (guide: {range[0]}–{range[1]}){within ? '' : ' · may be shortened or look thin in results'}
    </span>
  );
}
