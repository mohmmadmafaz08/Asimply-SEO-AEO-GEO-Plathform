import { Link } from 'react-router-dom';
import type { AiSource } from '@/src/lib/api/aiSchemas';
import { formatDateTime } from '@/src/lib/utils';
import { evidenceHref } from '../links';

const TYPE_LABELS: Record<string, string> = {
  site: 'Website', business: 'Business context', audit: 'Website Audit', page: 'Audited page', finding: 'Audit finding',
  search_totals: 'Search Console', query: 'Search query', search_page: 'Search Console page', recommendation: 'Opportunity',
  inspection: 'URL Inspection', candidate: 'Phrase on the site',
};

/** The evidence an AI item cites, each linked to the screen where it can be checked. */
export function EvidenceChips({ projectId, refs, sources }: { projectId: string; refs: string[]; sources: AiSource[] }) {
  const items = refs.map((ref) => sources.find((source) => source.ref === ref)).filter((item): item is AiSource => Boolean(item));
  if (items.length === 0) return null;
  return (
    <ul className="flex flex-wrap gap-1.5" aria-label="Evidence">
      {items.map((item) => {
        const href = evidenceHref(projectId, item.link);
        const title = `${TYPE_LABELS[item.type] ?? item.type}${item.asOf ? ` · ${formatDateTime(item.asOf)}` : ''}`;
        const body = (
          <>
            <span className="font-mono text-[10px] text-[var(--text-muted)]">{item.ref}</span>
            <span className="max-w-[260px] truncate">{item.label}</span>
          </>
        );
        const className = 'inline-flex max-w-full items-center gap-1.5 rounded-[5px] border border-[var(--border)] px-1.5 py-0.5 text-[11px] text-[var(--text-secondary)]';
        return (
          <li key={item.ref} className="max-w-full">
            {href ? <Link to={href} title={title} className={`${className} hover:border-[var(--accent)] hover:text-[var(--text-primary)]`}>{body}</Link>
              : <span title={title} className={className}>{body}</span>}
          </li>
        );
      })}
    </ul>
  );
}

/** Replaces evidence references in AI text (for example "P-3f2a1b") with the label of the item they name. */
export function withLabels(text: string, sources: AiSource[]): string {
  return text.replace(/\b([A-Z]-[0-9a-f]{6,32}|[A-Z]\d{1,3})\b/g, (ref) => {
    const source = sources.find((item) => item.ref === ref);
    return source ? source.label.replace(/^Page /, '') : ref;
  });
}
