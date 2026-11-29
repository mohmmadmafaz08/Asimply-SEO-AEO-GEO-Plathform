import { AlertCircle, ArrowDownRight, ArrowUpRight, CheckCircle2, Clock, HelpCircle, ShieldAlert, XCircle } from 'lucide-react';
import { Badge } from '@/src/components/ui/badge';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/src/components/ui/tooltip';
import type { Severity } from '@/src/lib/types';

export function SeverityBadge({ severity }: { severity: Severity }) {
  const map: Record<Severity, { variant: 'critical' | 'high' | 'medium' | 'low'; label: string }> = {
    critical: { variant: 'critical', label: 'Critical' },
    high: { variant: 'high', label: 'High' },
    medium: { variant: 'medium', label: 'Medium' },
    low: { variant: 'low', label: 'Low' },
  };
  const cfg = map[severity];
  return (
    <Badge variant={cfg.variant}>
      <AlertCircle className="h-3 w-3" />
      <span>{cfg.label}</span>
    </Badge>
  );
}

export function StatusBadge({ status }: { status: string }) {
  const normalized = status.toLowerCase();
  if (normalized === 'connected' || normalized === 'verified' || normalized === 'completed' || normalized === 'approved' || normalized === 'paid' || normalized === 'active' || normalized === 'answered') {
    const labelMap: Record<string, string> = {
      connected: 'Connected',
      verified: 'Verified',
      completed: 'Completed',
      approved: 'Approved',
      paid: 'Paid',
      active: 'Active',
      answered: 'Answered',
    };
    return (
      <Badge variant="success">
        <CheckCircle2 className="h-3 w-3" />
        <span>{labelMap[normalized] ?? status}</span>
      </Badge>
    );
  }
  if (normalized === 'failed' || normalized === 'error' || normalized === 'rejected' || normalized === 'past_due') {
    return (
      <Badge variant="critical">
        <XCircle className="h-3 w-3" />
        <span className="capitalize">{status.replace(/_/g, ' ')}</span>
      </Badge>
    );
  }
  if (normalized === 'awaiting_approval' || normalized === 'pending' || normalized === 'partial' || normalized === 'applied_not_verified') {
    return (
      <Badge variant="medium">
        <Clock className="h-3 w-3" />
        <span className="capitalize">{status.replace(/_/g, ' ')}</span>
      </Badge>
    );
  }
  if (normalized === 'in_progress' || normalized === 'running' || normalized === 'connecting' || normalized === 'in_review' || normalized === 'ready_to_publish') {
    return (
      <Badge variant="accent">
        <Clock className="h-3 w-3" />
        <span className="capitalize">{status.replace(/_/g, ' ')}</span>
      </Badge>
    );
  }
  if (normalized === 'never_automated') {
    return (
      <Badge variant="critical">
        <ShieldAlert className="h-3 w-3" />
        <span>Never automated</span>
      </Badge>
    );
  }
  return (
    <Badge variant="neutral">
      <span className="capitalize">{status.replace(/_/g, ' ')}</span>
    </Badge>
  );
}

export function EstimateBadge({ label = 'Estimate' }: { label?: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="inline-flex cursor-help items-center gap-1 rounded-[4px] border border-[var(--accent)]/30 bg-[var(--accent-soft)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--accent)] whitespace-nowrap shrink-0">
          <span>{label}</span>
          <HelpCircle className="h-3 w-3" />
        </span>
      </TooltipTrigger>
      <TooltipContent>
        AI answers vary. Results are sampled estimates, not guaranteed rankings.
      </TooltipContent>
    </Tooltip>
  );
}

export function TrendBadge({ delta }: { delta: number | null | undefined }) {
  if (delta === null || delta === undefined || delta === 0) {
    return <span className="text-[12px] text-[var(--text-muted)] tabular-nums">—</span>;
  }
  const positive = delta > 0;
  return (
    <span
      className={`inline-flex items-center gap-0.5 text-[12px] font-medium tabular-nums ${
        positive ? 'text-[var(--success)]' : 'text-[var(--critical)]'
      }`}
    >
      {positive ? <ArrowUpRight className="h-3.5 w-3.5" /> : <ArrowDownRight className="h-3.5 w-3.5" />}
      {positive ? `+${delta}` : delta}
    </span>
  );
}
