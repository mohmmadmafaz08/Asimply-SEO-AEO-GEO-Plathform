import { MARKETING_CONFIG } from '@/src/lib/config';
import { MarketingSection } from '../MarketingSection';

export function CapabilitiesSection() {
  const { capabilities } = MARKETING_CONFIG;
  return (
    <MarketingSection id="product" title={capabilities.title}>
      <dl className="divide-y divide-line border-y border-line">
        {capabilities.items.map((item) => (
          <div key={item.id} className="grid gap-2 py-7 md:grid-cols-[72px_minmax(0,1fr)_minmax(0,1fr)] md:gap-8">
            <dt className="contents">
              <span className="pt-0.5 font-mono text-sm text-accent">{item.label}</span>
              <span className="text-xl font-semibold tracking-tight text-primary">{item.title}</span>
            </dt>
            <dd className="text-base text-secondary">{item.description}</dd>
          </div>
        ))}
      </dl>
    </MarketingSection>
  );
}
