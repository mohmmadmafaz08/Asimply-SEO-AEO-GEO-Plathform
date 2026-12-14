import { lazy, Suspense } from 'react';
import type { DailyPoint } from '@/src/lib/api/updatesSchemas';
import { Skeleton } from '@/src/components/ui/skeleton';

const ImpactChart = lazy(() => import('./ImpactChart').then((module) => ({ default: module.ImpactChart })));

/** The chart library loads only where a chart is shown. */
export function LazyImpactChart({ daily }: { daily: DailyPoint[] }) {
  return (
    <Suspense fallback={<div role="status" aria-label="Loading chart"><Skeleton className="h-[300px] w-full" /></div>}>
      <ImpactChart daily={daily} />
    </Suspense>
  );
}
