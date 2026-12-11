import { Link } from 'react-router-dom';
import { Button } from '@/src/components/ui/button';
import { MARKETING_CONFIG } from '@/src/lib/config';
import { MarketingSection } from '../MarketingSection';

export function FinalCtaSection() {
  const { finalCta } = MARKETING_CONFIG;
  return (
    <MarketingSection title={finalCta.headline}>
      <Button asChild size="lg" className="h-10 text-base"><Link to={finalCta.ctaHref}>{finalCta.ctaLabel}</Link></Button>
    </MarketingSection>
  );
}
