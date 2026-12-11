import { lazy, Suspense } from 'react';
import type { SeoPerformance } from '@/src/lib/api/seoSchemas';
import { Skeleton } from '@/src/components/ui/skeleton';

const TrendChart = lazy(() => import('./TrendChart').then((module) => ({ default: module.TrendChart })));

/** The chart library is the largest part of SEO Intelligence, so it loads only where a chart is shown. */
export function LazyTrendChart({ performance }: { performance: SeoPerformance }) {
  return (
    <Suspense fallback={<div role="status" aria-label="Loading chart"><Skeleton className="h-[322px] w-full" /></div>}>
      <TrendChart performance={performance} />
    </Suspense>
  );
}
