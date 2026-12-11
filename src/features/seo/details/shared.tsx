import type { ReactNode } from 'react';
import { Sheet, SheetBody, SheetContent, SheetHeader, SheetTitle } from '@/src/components/ui/sheet';
import type { RecommendationType, SeoMetrics } from '@/src/lib/api/seoSchemas';
import { delta, formatCount, formatCtr, formatPosition, RECOMMENDATION_LABELS } from '../format';
import { MetricStrip } from '@/src/components/shared/Metrics';
import { MetricTile, PriorityPill } from '../components/primitives';

export function DetailSheet({ open, title, subtitle, onClose, children }: {
  open: boolean; title: string; subtitle?: ReactNode; onClose: () => void; children: ReactNode;
}) {
  return (
    <Sheet open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
      <SheetContent aria-describedby={undefined} className="max-w-2xl">
        <SheetHeader>
          <SheetTitle>{title}</SheetTitle>
          {subtitle && <div className="mt-1 text-xs text-secondary">{subtitle}</div>}
        </SheetHeader>
        <SheetBody className="space-y-8">{children}</SheetBody>
      </SheetContent>
    </Sheet>
  );
}

/** Clicks, impressions, CTR and position for the range; comparisons only against a collected previous period. */
export function MetricGrid({ current, previous }: { current: SeoMetrics | null; previous: SeoMetrics | null }) {
  return (
    <MetricStrip>
      <MetricTile label="Clicks" value={formatCount(current?.clicks)} delta={previous ? delta(current?.clicks, previous.clicks, 'count') : undefined} />
      <MetricTile label="Impressions" value={formatCount(current?.impressions)} delta={previous ? delta(current?.impressions, previous.impressions, 'count') : undefined} />
      <MetricTile label="CTR" value={formatCtr(current?.ctr)} delta={previous ? delta(current?.ctr, previous.ctr, 'ctr') : undefined} />
      <MetricTile label="Avg. position" value={formatPosition(current?.position)} delta={previous ? delta(current?.position, previous.position, 'position') : undefined} />
    </MetricStrip>
  );
}

type RecommendationRef = { id: string; type: string; priority: 'high' | 'medium' | 'low'; title: string };

export function RecommendationRefs({ items, onOpen, empty }: { items: RecommendationRef[]; onOpen: (id: string) => void; empty: string }) {
  if (items.length === 0) return <p className="text-sm text-secondary">{empty}</p>;
  return (
    <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line">
      {items.map((item) => (
        <li key={item.id}>
          <button type="button" onClick={() => onOpen(item.id)} className="flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm transition-colors hover:bg-subtle -outline-offset-2">
            <PriorityPill priority={item.priority} />
            <span className="min-w-0 flex-1 text-primary">{item.title}</span>
            <span className="shrink-0 text-xs text-muted">{RECOMMENDATION_LABELS[item.type as RecommendationType] ?? item.type}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

export function NoScopeNote() {
  return <p className="text-sm text-secondary">No Search Console data has been collected for this project, so there is nothing to show for this item.</p>;
}
