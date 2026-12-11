import type { ReactNode } from 'react';
import { RefreshCw } from 'lucide-react';
import { InlineError, InlineLoading } from '@/src/features/audit/components/states';
import { errorMessage } from '@/src/features/audit/useAudit';
import { Button } from '@/src/components/ui/button';
import type { AiGeneration } from '@/src/lib/api/aiSchemas';
import type { StoredKind } from '@/src/lib/api/aiApi';
import { aiGate } from '../links';
import { useAiStatus, useGenerate, useLatestGeneration } from '../useAi';
import { GateNote, GenerationMeta, Limitations, UsageText } from './AiMeta';

// One pattern for every stored AI result (summary, strategy, plan, page suggestions): the generate button, then the
// reason it is off, the running or failed request, and the stored result with its limitations and provenance.

export function useAiResult<K extends StoredKind>(projectId: string, kind: K, pageKey: string | null = null) {
  const status = useAiStatus(projectId);
  const latest = useLatestGeneration(projectId, kind, pageKey);
  const run = useGenerate(projectId, kind, pageKey);
  return { status, latest, run, gate: aiGate(status.data), generation: run.data?.generation ?? latest.data ?? null };
}

type AiResult<K extends StoredKind> = ReturnType<typeof useAiResult<K>>;

/** Generates only on this click. The first run is the filled button; replacing a stored result is quieter. */
export function GenerateButton<K extends StoredKind>({ result, idleLabel }: { result: AiResult<K>; idleLabel: string }) {
  const { generation, run, gate } = result;
  return (
    <Button variant={generation ? 'outline' : 'default'} disabled={!gate.canRun} loading={run.isPending} onClick={() => run.mutate()}>
      {generation && !run.isPending && <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />}
      {run.isPending ? 'Generating…' : generation ? 'Regenerate' : idleLabel}
    </Button>
  );
}

export function AiResultBody<K extends StoredKind>({ result, pendingText, loadingLabel, loadError, empty, children }: {
  result: AiResult<K>; pendingText: string; loadingLabel: string; loadError: string; empty: string;
  children: (generation: AiGeneration<K>) => ReactNode;
}) {
  const { status, latest, run, gate, generation } = result;
  return (
    <div className="space-y-4">
      <GateNote reason={gate.reason} />
      {run.isError && <p role="alert" className="text-sm text-critical">{errorMessage(run.error, 'The AI request failed.')}</p>}
      {run.isPending && <p role="status" className="text-sm text-secondary">{pendingText}</p>}
      {latest.isPending ? <InlineLoading label={loadingLabel} />
        : latest.isError ? <InlineError message={errorMessage(latest.error, loadError)} onRetry={() => void latest.refetch()} />
        : !generation ? <p className="text-sm text-secondary">{empty}</p>
        : (
          <>
            {children(generation)}
            <div className="space-y-2">
              <Limitations items={generation.output.limitations} />
              <GenerationMeta generation={generation} />
            </div>
          </>
        )}
      {status.data && <UsageText status={status.data} />}
    </div>
  );
}
