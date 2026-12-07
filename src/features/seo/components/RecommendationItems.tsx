import type { SeoRecommendation } from '@/src/lib/api/seoSchemas';
import { formatDateTime } from '@/src/lib/utils';
import { EFFORT_LABELS, RECOMMENDATION_LABELS } from '../format';
import { PriorityPill } from './primitives';

/** Recommendations as a list of buttons that open the detail panel. The title and next action are the engine's text. */
export function RecommendationItems({ items, onOpen }: { items: SeoRecommendation[]; onOpen: (id: string) => void }) {
  return (
    <ul className="divide-y divide-[var(--border)] rounded-[8px] border border-[var(--border)]">
      {items.map((item) => (
        <li key={item.id}>
          <button type="button" onClick={() => onOpen(item.id)}
            className="flex w-full flex-col gap-1.5 px-3 py-3 text-left hover:bg-[var(--surface-subtle)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--accent)] sm:flex-row sm:items-start sm:gap-3">
            <PriorityPill priority={item.priority} />
            <span className="min-w-0 flex-1">
              <span className="block text-[13px] font-medium text-[var(--text-primary)]">{item.title}</span>
              <span className="mt-0.5 block text-[12px] leading-4 text-[var(--text-secondary)]">{item.next_action}</span>
            </span>
            <span className="shrink-0 text-[11px] text-[var(--text-secondary)] sm:text-right">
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
