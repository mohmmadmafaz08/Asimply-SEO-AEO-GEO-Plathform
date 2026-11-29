import { Copy, Check } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/src/components/ui/button';

export function DiffViewer({
  before,
  after,
  beforeLabel = 'Current',
  afterLabel = 'Proposed',
}: {
  before: string;
  after: string;
  beforeLabel?: string;
  afterLabel?: string;
}) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    await navigator.clipboard?.writeText(after);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
      <div className="rounded-[8px] border border-[var(--border)] bg-[var(--surface-subtle)]">
        <div className="border-b border-[var(--border)] px-3 py-2 text-[11px] font-medium text-[var(--text-secondary)]">
          {beforeLabel}
        </div>
        <pre className="overflow-x-auto p-3 font-mono text-[12px] leading-5 text-[var(--text-secondary)] whitespace-pre-wrap break-all">
          {before || '—'}
        </pre>
      </div>
      <div className="rounded-[8px] border border-[var(--accent)]/30 bg-[var(--bg)]">
        <div className="flex items-center justify-between border-b border-[var(--border)] px-3 py-1.5">
          <span className="text-[11px] font-medium text-[var(--accent)]">{afterLabel}</span>
          <Button variant="ghost" size="sm" className="h-6 px-2 text-[11px]" onClick={handleCopy}>
            {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
            {copied ? 'Copied' : 'Copy'}
          </Button>
        </div>
        <pre className="overflow-x-auto p-3 font-mono text-[12px] leading-5 text-[var(--text-primary)] whitespace-pre-wrap break-all">
          {after || '—'}
        </pre>
      </div>
    </div>
  );
}
