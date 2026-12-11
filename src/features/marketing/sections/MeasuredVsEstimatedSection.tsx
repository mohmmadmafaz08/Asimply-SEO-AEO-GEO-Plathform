import { MARKETING_CONFIG } from '@/src/lib/config';
import { MarketingSection } from '../MarketingSection';

type Side = { title: string; subtitle: string; sources: readonly string[] };

function SourceList({ side }: { side: Side }) {
  return (
    <div className="p-6 sm:p-7">
      <h3 className="text-xl font-semibold tracking-tight text-primary">{side.title}</h3>
      <p className="mt-1 text-sm text-secondary">{side.subtitle}</p>
      <ul className="mt-5 divide-y divide-line border-t border-line text-base text-primary">
        {side.sources.map((source) => <li key={source} className="py-2.5">{source}</li>)}
      </ul>
    </div>
  );
}

export function MeasuredVsEstimatedSection() {
  const { measuredVsEstimated: content } = MARKETING_CONFIG;
  return (
    <MarketingSection title={content.title} description={content.explanation}>
      <div className="grid divide-y divide-line rounded-lg border border-line md:grid-cols-2 md:divide-x md:divide-y-0">
        <SourceList side={content.measured} />
        <SourceList side={content.estimated} />
      </div>
    </MarketingSection>
  );
}
