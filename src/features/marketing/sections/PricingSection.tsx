import { Link } from 'react-router-dom';
import { APP_CONFIG, MARKETING_CONFIG } from '@/src/lib/config';
import { MarketingSection } from '../MarketingSection';
import { PlanGrid } from '../PlanGrid';

export function PricingSection() {
  return (
    <MarketingSection id="pricing" title={MARKETING_CONFIG.pricing.title}>
      <PlanGrid />
      <p className="mt-4 text-sm text-secondary">
        {APP_CONFIG.pricingDisclaimer}{' '}
        <Link to="/pricing" className="text-accent underline underline-offset-4">Compare all plan limits</Link>
      </p>
    </MarketingSection>
  );
}
