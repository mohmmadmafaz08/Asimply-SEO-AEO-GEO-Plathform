import { MARKETING_CONFIG } from '@/src/lib/config';
import { MarketingSection } from '../MarketingSection';

export function GovernanceSection() {
  const { governance } = MARKETING_CONFIG;
  return (
    <MarketingSection title={governance.title} description={governance.footnote} inverse>
      <div className="grid gap-8 md:grid-cols-3">
        {governance.columns.map((column) => (
          <div key={column.title} className="border-t border-strong pt-5">
            <h3 className="text-lg font-semibold text-primary">{column.title}</h3>
            <p className="mt-2 text-base text-secondary">{column.description}</p>
          </div>
        ))}
      </div>
    </MarketingSection>
  );
}
