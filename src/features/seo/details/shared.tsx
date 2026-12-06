import type { ReactNode } from 'react';
import { Sheet, SheetBody, SheetContent, SheetHeader, SheetTitle } from '@/src/components/ui/sheet';
import type { RecommendationType, SeoMetrics } from '@/src/lib/api/seoSchemas';
import { delta, formatCount, formatCtr, formatPosition, RECOMMENDATION_LABELS } from '../format';
import { MetricTile, PriorityPill } from '../components/primitives';

export function DetailSheet({ open, title, subtitle, onClose, children }: {
  open: boolean; title: string; subtitle?: ReactNode; onClose: () => void; children: ReactNode;
}) {
  return (
    <Sheet open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
      <SheetContent aria-describedby={undefined} className="max-w-2xl">
        <SheetHeader>
          <SheetTitle>{title}</SheetTitle>
          {subtitle && <div className="mt-1 text-[12px] text-[var(--text-secondary)]">{subtitle}</div>}
        </SheetHeader>
        <SheetBody className="space-y-6">{children}</SheetBody>
      </SheetContent>
    </Sheet>
  );
}

/** Clicks, impressions, CTR and position for the range; comparisons only against a collected previous period. */
export function MetricGrid({ current, previous }: { current: SeoMetrics | null; previous: SeoMetrics | null }) {
  return (
    <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      <MetricTile label="Clicks" value={formatCount(current?.clicks)} delta={previous ? delta(current?.clicks, previous.clicks, 'count') : undefined} />
      <MetricTile label="Impressions" value={formatCount(current?.impressions)} delta={previous ? delta(current?.impressions, previous.impressions, 'count') : undefined} />
      <MetricTile label="CTR" value={formatCtr(current?.ctr)} delta={previous ? delta(current?.ctr, previous.ctr, 'ctr') : undefined} />
      <MetricTile label="Avg. position" value={formatPosition(current?.position)} delta={previous ? delta(current?.position, previous.position, 'position') : undefined} />
    </dl>
  );
}

type RecommendationRef = { id: string; type: string; priority: 'high' | 'medium' | 'low'; title: string };

export function RecommendationRefs({ items, onOpen, empty }: { items: RecommendationRef[]; onOpen: (id: string) => void; empty: string }) {
  if (items.length === 0) return <p className="text-[13px] text-[var(--text-secondary)]">{empty}</p>;
  return (
    <ul className="divide-y divide-[var(--border)] rounded-[8px] border border-[var(--border)]">
      {items.map((item) => (
        <li key={item.id}>
          <button type="button" onClick={() => onOpen(item.id)} className="flex w-full items-center gap-2 px-3 py-2 text-left text-[13px] hover:bg-[var(--surface-subtle)]">
            <PriorityPill priority={item.priority} />
            <span className="min-w-0 flex-1 text-[var(--text-primary)]">{item.title}</span>
            <span className="shrink-0 text-[11px] text-[var(--text-secondary)]">{RECOMMENDATION_LABELS[item.type as RecommendationType] ?? item.type}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

export function NoScopeNote() {
  return <p className="text-[13px] text-[var(--text-secondary)]">No Search Console data has been collected for this project, so there is nothing to show for this item.</p>;
}
