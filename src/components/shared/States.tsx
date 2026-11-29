import React from 'react';
import { AlertTriangle, Inbox, PlugZap, RefreshCw } from 'lucide-react';
import { Button } from '@/src/components/ui/button';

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
  secondaryAction?: React.ReactNode;
  icon?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-[10px] border border-dashed border-[var(--border)] bg-[var(--surface-subtle)] px-6 py-12 text-center">
      <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-[8px] border border-[var(--border)] bg-[var(--bg)] text-[var(--text-muted)]">
        {icon ?? <Inbox className="h-5 w-5" />}
      </div>
      <h4 className="text-[15px] font-semibold text-[var(--text-primary)]">{title}</h4>
      <p className="mt-1 max-w-md text-[13px] leading-5 text-[var(--text-secondary)]">
        {description}
      </p>
      {(actionLabel || secondaryAction) && (
        <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
          {actionLabel && onAction && (
            <Button size="sm" onClick={onAction}>
              {actionLabel}
            </Button>
          )}
          {secondaryAction}
        </div>
      )}
    </div>
  );
}

export function SetupPrompt({
  integrationName,
  description,
  ctaLabel = 'Connect integration',
  onConnect,
}: {
  integrationName: string;
  description: string;
  ctaLabel?: string;
  onConnect: () => void;
}) {
  return (
    <div className="flex flex-col justify-between gap-4 rounded-[10px] border border-[var(--border)] bg-[var(--surface-subtle)] p-5 sm:flex-row sm:items-center">
      <div className="flex items-start gap-3">
        <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-[7px] border border-[var(--border)] bg-[var(--bg)] text-[var(--accent)]">
          <PlugZap className="h-4 w-4" />
        </div>
        <div>
          <h4 className="text-[14px] font-semibold text-[var(--text-primary)]">
            {integrationName} is not configured
          </h4>
          <p className="mt-0.5 text-[13px] leading-5 text-[var(--text-secondary)]">
            {description}
          </p>
        </div>
      </div>
      <Button variant="outline" size="sm" onClick={onConnect}>
        {ctaLabel}
      </Button>
    </div>
  );
}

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
    <div className="flex flex-col items-center justify-center rounded-[10px] border border-[var(--critical)]/30 bg-[var(--critical-soft)] px-6 py-10 text-center">
      <AlertTriangle className="mb-2.5 h-5 w-5 text-[var(--critical)]" />
      <h4 className="text-[14px] font-semibold text-[var(--text-primary)]">{title}</h4>
      <p className="mt-1 max-w-md text-[13px] text-[var(--text-secondary)]">{message}</p>
      {onRetry && (
        <Button variant="outline" size="sm" className="mt-4" onClick={onRetry}>
          <RefreshCw className="h-3.5 w-3.5" />
          Retry
        </Button>
      )}
    </div>
  );
}
