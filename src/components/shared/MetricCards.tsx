import React from 'react';
import { Card, CardContent } from '@/src/components/ui/card';
import { Button } from '@/src/components/ui/button';
import { Skeleton } from '@/src/components/ui/skeleton';
import { EstimateBadge } from './Badges';

interface ScoreCardProps {
  title: string;
  score: number | null;
  maxScore?: number;
  suffix?: string;
  measuredLabel?: string;
  isEstimate?: boolean;
  ctaLabel?: string;
  onCtaClick?: () => void;
  loading?: boolean;
  metaText?: string;
}

export function ScoreCard({
  title,
  score,
  maxScore = 100,
  suffix = '',
  measuredLabel,
  isEstimate = false,
  ctaLabel,
  onCtaClick,
  loading = false,
  metaText,
}: ScoreCardProps) {
  return (
    <Card>
      <CardContent className="p-5">
        <div className="flex items-start justify-between gap-2">
          <span className="text-[13px] font-medium text-[var(--text-secondary)]">{title}</span>
          {isEstimate ? (
            <EstimateBadge />
          ) : measuredLabel ? (
            <span className="text-[11px] font-medium text-[var(--text-muted)]">{measuredLabel}</span>
          ) : null}
        </div>
        {loading ? (
          <div className="mt-3 space-y-2">
            <Skeleton className="h-8 w-24" />
            <Skeleton className="h-3 w-32" />
          </div>
        ) : score === null ? (
          <div className="mt-3 flex flex-col gap-2">
            <div className="text-[15px] font-medium text-[var(--text-muted)]">Not measured yet</div>
            {ctaLabel && onCtaClick && (
              <div>
                <Button variant="outline" size="sm" onClick={onCtaClick}>
                  {ctaLabel}
                </Button>
              </div>
            )}
          </div>
        ) : (
          <div className="mt-3">
            <div className="flex items-baseline gap-1.5">
              <span className="font-display text-[28px] font-semibold leading-none tracking-tight text-[var(--text-primary)] tabular-nums">
                {score}
                {suffix}
              </span>
              {!suffix && (
                <span className="text-[13px] text-[var(--text-muted)] tabular-nums">/ {maxScore}</span>
              )}
            </div>
            {metaText && (
              <p className="mt-2 text-[12px] text-[var(--text-muted)]">{metaText}</p>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

interface StatCardProps {
  label: string;
  value: string | number | null;
  subtext?: string;
  isEstimate?: boolean;
  sourceLabel?: string;
  action?: React.ReactNode;
  loading?: boolean;
}

export function StatCard({
  label,
  value,
  subtext,
  isEstimate = false,
  sourceLabel,
  action,
  loading = false,
}: StatCardProps) {
  return (
    <Card>
      <CardContent className="p-5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[13px] font-medium text-[var(--text-secondary)]">{label}</span>
          {isEstimate ? (
            <EstimateBadge />
          ) : sourceLabel ? (
            <span className="text-[11px] text-[var(--text-muted)]">{sourceLabel}</span>
          ) : null}
        </div>
        {loading ? (
          <div className="mt-3 space-y-2">
            <Skeleton className="h-7 w-20" />
            <Skeleton className="h-3 w-28" />
          </div>
        ) : (
          <div className="mt-2.5">
            <div className="font-display text-[24px] font-semibold leading-8 tracking-tight text-[var(--text-primary)] tabular-nums">
              {value === null || value === undefined ? '—' : value}
            </div>
            {subtext && <p className="mt-1 text-[12px] text-[var(--text-muted)]">{subtext}</p>}
            {action && <div className="mt-3">{action}</div>}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
