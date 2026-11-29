import { MARKETING_CONFIG } from '@/src/lib/config';
import { FramedBand, SectionEyebrow } from '../SectionFrame';

export function ByTheNumbersSection() {
  const { byTheNumbers } = MARKETING_CONFIG;

  return (
    <FramedBand>
      <div className="px-5 py-14 sm:px-10 sm:py-18 lg:px-14">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <SectionEyebrow>{byTheNumbers.eyebrow}</SectionEyebrow>
          <p className="text-[12px] font-medium text-[#5B606B]">{byTheNumbers.caption}</p>
        </div>

        <div className="mt-8 grid grid-cols-1 divide-y divide-[#E7E8EC] border-y border-[#E7E8EC] sm:grid-cols-3 sm:divide-x sm:divide-y-0">
          {byTheNumbers.items.map((item, idx) => (
            <div
              key={item.label}
              className={`py-7 sm:py-8 ${
                idx === 0
                  ? 'sm:pr-8'
                  : idx === 1
                  ? 'sm:px-8'
                  : 'sm:pl-8'
              }`}
            >
              <div className="font-display text-[56px] font-semibold leading-none tracking-[-0.04em] text-[#16181D] tabular-nums sm:text-[72px]">
                {item.value}
              </div>
              <p className="mt-3 text-[15px] leading-[1.45] text-[#5B606B]">
                {item.label}
              </p>
            </div>
          ))}
        </div>
      </div>
    </FramedBand>
  );
}
