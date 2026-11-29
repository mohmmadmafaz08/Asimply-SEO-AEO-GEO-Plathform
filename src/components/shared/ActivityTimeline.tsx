import { formatDateTime } from '@/src/lib/utils';

export interface TimelineItem {
  id: string;
  actor: string;
  description: string;
  timestamp: string;
  target?: string;
}

export function ActivityTimeline({ items }: { items: TimelineItem[] }) {
  if (items.length === 0) {
    return (
      <p className="py-4 text-[13px] text-[var(--text-muted)]">
        No recorded activity yet.
      </p>
    );
  }
  return (
    <ol className="divide-y divide-[var(--border)]">
      {items.map((item) => (
        <li key={item.id} className="flex flex-col gap-1 py-3 first:pt-0 last:pb-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[13px] font-medium text-[var(--text-primary)]">
              {item.description}
            </span>
            <span className="text-[12px] text-[var(--text-muted)] tabular-nums">
              {formatDateTime(item.timestamp)}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-[12px] text-[var(--text-secondary)]">
            <span>{item.actor}</span>
            {item.target && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono text-[11px] truncate max-w-md">{item.target}</span>
              </>
            )}
          </div>
        </li>
      ))}
    </ol>
  );
}
