import { MARKETING_CONFIG } from '@/src/lib/config';
import { EstimateTag, FramedBand, SectionEyebrow } from '../SectionFrame';

export function MeasuredVsEstimatedSection() {
  const { measuredVsEstimated } = MARKETING_CONFIG;

  return (
    <FramedBand>
      <div className="px-5 py-14 sm:px-10 sm:py-20 lg:px-14">
        <div className="max-w-[760px]">
          <SectionEyebrow>{measuredVsEstimated.eyebrow}</SectionEyebrow>
          <h2 className="mt-3 font-display text-[32px] font-semibold leading-[1.08] tracking-[-0.025em] text-[#16181D] sm:text-[44px] lg:text-[48px] [text-wrap:balance]">
            {measuredVsEstimated.title}
          </h2>
          <p className="mt-4 max-w-[640px] text-[15px] leading-[1.65] text-[#5B606B] sm:text-[16px]">
            {measuredVsEstimated.explanation}
          </p>
        </div>

        <div className="mt-10 grid grid-cols-1 gap-5 md:grid-cols-2">
          {/* Measured panel */}
          <div className="rounded-[12px] border border-[#E7E8EC] bg-[#FFFFFF] p-6 sm:p-7">
            <div className="flex items-center justify-between gap-2 border-b border-[#E7E8EC] pb-4">
              <div>
                <h3 className="font-display text-[22px] font-semibold text-[#16181D]">
                  {measuredVsEstimated.measured.title}
                </h3>
                <p className="mt-1 text-[13px] text-[#5B606B]">
                  {measuredVsEstimated.measured.subtitle}
                </p>
              </div>
              <span className="rounded-[4px] border border-[#E7E8EC] bg-[#FAFAFB] px-2 py-0.5 text-[11px] font-medium text-[#16181D] whitespace-nowrap shrink-0">
                Measured
              </span>
            </div>

            <ul className="mt-5 space-y-3 text-[14px] leading-[1.55] text-[#16181D]">
              {measuredVsEstimated.measured.sources.map((item) => (
                <li key={item} className="flex items-start gap-2.5">
                  <span className="mt-2 h-1.5 w-1.5 rounded-full bg-[#16181D] shrink-0" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>

          {/* Estimated panel */}
          <div className="rounded-[12px] border border-[#E7E8EC] bg-[#FAFAFB] p-6 sm:p-7">
            <div className="flex items-center justify-between gap-2 border-b border-[#E7E8EC] pb-4">
              <div>
                <h3 className="font-display text-[22px] font-semibold text-[#16181D]">
                  {measuredVsEstimated.estimated.title}
                </h3>
                <p className="mt-1 text-[13px] text-[#5B606B]">
                  {measuredVsEstimated.estimated.subtitle}
                </p>
              </div>
              <EstimateTag />
            </div>

            <ul className="mt-5 space-y-3 text-[14px] leading-[1.55] text-[#5B606B]">
              {measuredVsEstimated.estimated.sources.map((item) => (
                <li key={item} className="flex items-start gap-2.5">
                  <span className="mt-2 h-1.5 w-1.5 rounded-full bg-[#5B5BD6] shrink-0" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </FramedBand>
  );
}
