import { DotDividerStrip } from '@/src/features/marketing/SectionFrame';
import { NavbarSection } from '@/src/features/marketing/sections/NavbarSection';
import { HeroSection } from '@/src/features/marketing/sections/HeroSection';
import { ConnectsWithSection } from '@/src/features/marketing/sections/ConnectsWithSection';
import { CapabilitiesBentoSection } from '@/src/features/marketing/sections/CapabilitiesBentoSection';
import { HowItWorksSection } from '@/src/features/marketing/sections/HowItWorksSection';
import { AutopilotDarkSection } from '@/src/features/marketing/sections/AutopilotDarkSection';
import { MeasuredVsEstimatedSection } from '@/src/features/marketing/sections/MeasuredVsEstimatedSection';
import { ByTheNumbersSection } from '@/src/features/marketing/sections/ByTheNumbersSection';
import { PricingSection } from '@/src/features/marketing/sections/PricingSection';
import { FaqSection } from '@/src/features/marketing/sections/FaqSection';
import { FinalCtaSection } from '@/src/features/marketing/sections/FinalCtaSection';
import { FooterSection } from '@/src/features/marketing/sections/FooterSection';

export default function LandingPage() {
  return (
    <div className="min-h-screen bg-[#FFFFFF] text-[#16181D]">
      <NavbarSection />
      <main>
        <HeroSection />
        <DotDividerStrip />
        <ConnectsWithSection />
        <DotDividerStrip />
        <CapabilitiesBentoSection />
        <DotDividerStrip />
        <HowItWorksSection />
        <DotDividerStrip />
        <AutopilotDarkSection />
        <DotDividerStrip />
        <MeasuredVsEstimatedSection />
        <DotDividerStrip />
        <ByTheNumbersSection />
        <DotDividerStrip />
        <PricingSection />
        <DotDividerStrip />
        <FaqSection />
        <DotDividerStrip />
        <FinalCtaSection />
      </main>
      <FooterSection />
    </div>
  );
}
