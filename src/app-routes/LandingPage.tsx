import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { HeroSection } from '@/src/features/marketing/sections/HeroSection';
import { ConnectsWithSection } from '@/src/features/marketing/sections/ConnectsWithSection';
import { CapabilitiesSection } from '@/src/features/marketing/sections/CapabilitiesSection';
import { HowItWorksSection } from '@/src/features/marketing/sections/HowItWorksSection';
import { GovernanceSection } from '@/src/features/marketing/sections/GovernanceSection';
import { MeasuredVsEstimatedSection } from '@/src/features/marketing/sections/MeasuredVsEstimatedSection';
import { PricingSection } from '@/src/features/marketing/sections/PricingSection';
import { FaqSection } from '@/src/features/marketing/sections/FaqSection';
import { FinalCtaSection } from '@/src/features/marketing/sections/FinalCtaSection';

export default function LandingPage() {
  const { hash, key } = useLocation();
  // The router does not move to a #part by itself; `key` changes on every click, so the same link works twice.
  useEffect(() => {
    if (hash) document.getElementById(hash.slice(1))?.scrollIntoView();
  }, [hash, key]);

  return (
    <>
      <HeroSection />
      <ConnectsWithSection />
      <CapabilitiesSection />
      <HowItWorksSection />
      <GovernanceSection />
      <MeasuredVsEstimatedSection />
      <PricingSection />
      <FaqSection />
      <FinalCtaSection />
    </>
  );
}
