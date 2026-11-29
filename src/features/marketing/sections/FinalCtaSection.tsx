import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { MARKETING_CONFIG } from '@/src/lib/config';
import { FramedBand } from '../SectionFrame';

export function FinalCtaSection() {
  const { finalCta } = MARKETING_CONFIG;

  return (
    <FramedBand innerClassName="marketing-lavender-band">
      <div className="px-5 py-16 text-center sm:px-10 sm:py-22 lg:px-14">
        <h2 className="mx-auto max-w-[680px] font-display text-[34px] font-semibold leading-[1.08] tracking-[-0.025em] text-[#16181D] sm:text-[46px] lg:text-[52px] [text-wrap:balance]">
          {finalCta.headline}
        </h2>
        <div className="mt-8 flex justify-center">
          <Link
            to={finalCta.ctaHref}
            className="inline-flex h-11 items-center justify-center gap-2 rounded-[7px] bg-[#5B5BD6] px-6 text-[15px] font-medium text-white whitespace-nowrap shrink-0 transition-colors hover:bg-[#4F4FC4]"
          >
            {finalCta.ctaLabel}
            <ArrowRight className="h-4 w-4" />
          </Link>
        </div>
      </div>
    </FramedBand>
  );
}
