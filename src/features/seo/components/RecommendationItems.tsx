import type { SeoRecommendation } from '@/src/lib/api/seoSchemas';
import { formatDateTime } from '@/src/lib/utils';
import { EFFORT_LABELS, RECOMMENDATION_LABELS } from '../format';
import { PriorityPill } from './primitives';

/** Recommendations as a list of buttons that open the detail panel. The title and next action are the engine's text. */
export function RecommendationItems({ items, onOpen }: { items: SeoRecommendation[]; onOpen: (id: string) => void }) {
  return (
    <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line">
      {items.map((item) => (
        <li key={item.id}>
          <button type="button" onClick={() => onOpen(item.id)}
            className="flex w-full flex-col gap-1 px-4 py-3 text-left transition-colors hover:bg-subtle -outline-offset-2 sm:flex-row sm:items-start sm:gap-3">
            <span className="flex w-[68px] shrink-0 pt-px"><PriorityPill priority={item.priority} /></span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium text-primary">{item.title}</span>
              <span className="mt-0.5 block text-xs text-secondary">{item.next_action}</span>
            </span>
            <span className="shrink-0 text-xs text-muted sm:text-right">
              {RECOMMENDATION_LABELS[item.type]}
              {item.effort && <span className="block">{EFFORT_LABELS[item.effort]}</span>}
              {item.status === 'no_longer_detected' && <span className="block">Not detected since {formatDateTime(item.last_detected_at)}</span>}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
