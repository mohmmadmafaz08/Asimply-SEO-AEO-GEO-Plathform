import { Link } from 'react-router-dom';
import { PriorityPill } from '@/src/features/seo/components/primitives';
import { seoPath } from '@/src/features/seo/seoParams';
import { Section } from '@/src/components/shared/Section';
import { Skeleton } from '@/src/components/ui/skeleton';
import { formatDateTime } from '@/src/lib/utils';
import { AiLabel } from './components/AiMeta';
import { withLabels } from './components/Evidence';
import { useLatestGeneration } from './useAi';

const PRIORITIES = 3;

/** The stored Business SEO Summary in short, for the Project Overview. Reads only: it never asks the AI for anything. */
export function AiSummaryDigest({ projectId }: { projectId: string }) {
  const latest = useLatestGeneration(projectId, 'summary');
  const generation = latest.data ?? null;
  return (
    <Section title="Business SEO Summary" meta={generation && <AiLabel />}
      actions={<Link to={seoPath(projectId)} className="text-sm font-medium text-accent hover:underline">{generation ? 'Read' : 'Open'}</Link>}>
      {latest.isPending ? <Skeleton className="h-20 w-full" />
        : latest.isError ? <p className="text-sm text-secondary">The stored summary could not be loaded.</p>
        : !generation ? <p className="text-sm text-secondary">No AI summary has been generated for this project yet.</p>
        : (
          <div className="space-y-3">
            <p className="text-sm text-primary">{withLabels(generation.output.headline, generation.sources)}</p>
            {generation.output.priorities.length > 0 && (
              <ol className="divide-y divide-line border-y border-line" aria-label="AI priorities">
                {generation.output.priorities.slice(0, PRIORITIES).map((item, index) => (
                  <li key={index} className="flex items-start gap-3 py-2 text-sm text-primary">
                    <span className="flex w-[68px] shrink-0 pt-px">{item.priority && <PriorityPill priority={item.priority} />}</span>
                    <span className="min-w-0">{withLabels(item.title, generation.sources)}</span>
                  </li>
                ))}
              </ol>
            )}
            <p className="text-xs text-muted">
              Generated {formatDateTime(generation.createdAt)}{generation.stale && ' · The project data changed since then'}
            </p>
          </div>
        )}
    </Section>
  );
}
