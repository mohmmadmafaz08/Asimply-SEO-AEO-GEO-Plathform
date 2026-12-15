import type { Quote } from '@/src/lib/api/competitorSchemas';
import { PageUrl } from '@/src/features/audit/components/primitives';

/** Short quotes from public pages with the place and page each was read from. Shown as text only, never rendered as HTML. */
export function Quotes({ items, label, showDomain = true }: { items: Quote[]; label: string; showDomain?: boolean }) {
  if (items.length === 0) return null;
  return (
    <ul aria-label={label} className="space-y-2">
      {items.map((item, index) => (
        <li key={`${item.url}-${item.where}-${index}`} className="min-w-0 space-y-0.5 text-sm">
          <p className="break-words text-primary">“{item.text}”</p>
          <p className="flex flex-wrap items-baseline gap-x-2 text-xs text-muted">
            <span>{showDomain ? `${item.domain} · ` : ''}{item.where}</span>
            {item.url && <PageUrl url={item.url} />}
          </p>
        </li>
      ))}
    </ul>
  );
}
