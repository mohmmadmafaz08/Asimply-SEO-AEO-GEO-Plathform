import { cn } from '@/src/lib/utils';

export function Skeleton({ className }: { className?: string }) {
  return (
    <div
      className={cn(
        'animate-pulse rounded-[6px] bg-[var(--border)]/60',
        className
      )}
    />
  );
}
