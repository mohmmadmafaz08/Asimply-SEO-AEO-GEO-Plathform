import type { ReactNode } from 'react';
import { RefreshCw } from 'lucide-react';
import { Button } from '@/src/components/ui/button';

/** Nothing to show, and why. Says what to do next when the user can do something. */
export function EmptyState({
  title,
  description,
  actionLabel,
  onAction,
  secondaryAction,
  icon,
}: {
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
  secondaryAction?: ReactNode;
  icon?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center rounded-lg border border-line px-6 py-10 text-center">
      {icon && <div className="mb-3 text-muted">{icon}</div>}
      <p className="text-base font-semibold text-primary">{title}</p>
      <p className="mt-1 max-w-md text-sm text-secondary">{description}</p>
      {(actionLabel || secondaryAction) && (
        <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
          {actionLabel && onAction && <Button onClick={onAction}>{actionLabel}</Button>}
          {secondaryAction}
        </div>
      )}
    </div>
  );
}

/** Loading failed. Always offers the retry when there is one. */
export function ErrorState({
  title = 'Unable to load data',
  message,
  onRetry,
}: {
  title?: string;
  message: string;
  onRetry?: () => void;
}) {
  return (
    <div className="flex flex-col items-center rounded-lg bg-critical-soft px-6 py-8 text-center">
      <p className="text-base font-semibold text-primary">{title}</p>
      <p className="mt-1 max-w-md break-words text-sm text-secondary">{message}</p>
      {onRetry && (
        <Button variant="outline" className="mt-4" onClick={onRetry}>
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          Retry
        </Button>
      )}
    </div>
  );
}
