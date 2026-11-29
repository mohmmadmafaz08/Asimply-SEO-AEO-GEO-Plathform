import { MARKETING_CONFIG } from '@/src/lib/config';
import { FramedBand, SectionEyebrow } from '../SectionFrame';

export function AutopilotDarkSection() {
  const { autopilotDark } = MARKETING_CONFIG;

  return (
    <FramedBand dark>
      <div className="px-5 py-16 sm:px-10 sm:py-22 lg:px-14">
        <div className="max-w-[760px]">
          <SectionEyebrow dark>{autopilotDark.eyebrow}</SectionEyebrow>
          <h2 className="mt-3 font-display text-[34px] font-semibold leading-[1.06] tracking-[-0.025em] text-white sm:text-[46px] lg:text-[52px] [text-wrap:balance]">
            {autopilotDark.title}
          </h2>
        </div>

        <div className="mt-12 grid grid-cols-1 border-y border-dotted border-[#2F3441] md:grid-cols-3 md:divide-x md:divide-dotted md:divide-[#2F3441]">
          {autopilotDark.columns.map((col, idx) => (
            <div
              key={col.title}
              className={`py-7 md:py-8 ${
                idx === 0
                  ? 'md:pr-8'
                  : idx === 1
                  ? 'border-t border-dotted border-[#2F3441] md:border-t-0 md:px-8'
                  : 'border-t border-dotted border-[#2F3441] md:border-t-0 md:pl-8'
              }`}
            >
              <span className="font-mono text-[12px] text-[#9DA3B0] tabular-nums">
                0{idx + 1}
              </span>
              <h3 className="mt-3 font-display text-[20px] font-semibold tracking-[-0.015em] text-white">
                {col.title}
              </h3>
              <p className="mt-2.5 text-[14px] leading-[1.65] text-[#B5BAC6]">
                {col.description}
              </p>
            </div>
          ))}
        </div>

        <p className="mt-8 text-[13px] font-medium text-[#9DA3B0]">
          {autopilotDark.footnote}
        </p>
      </div>
    </FramedBand>
  );
}
