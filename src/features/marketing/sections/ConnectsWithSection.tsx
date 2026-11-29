import { MARKETING_CONFIG } from '@/src/lib/config';
import { FramedBand, SectionEyebrow } from '../SectionFrame';

export function ConnectsWithSection() {
  const { connectsWith } = MARKETING_CONFIG;

  return (
    <FramedBand>
      <div className="px-5 py-10 sm:px-10 sm:py-12 lg:px-14">
        <div className="text-center">
          <SectionEyebrow>{connectsWith.eyebrow}</SectionEyebrow>
        </div>

        <ul className="mt-6 flex flex-wrap items-center justify-center gap-x-8 gap-y-3">
          {connectsWith.providers.map((name) => (
            <li
              key={name}
              className="text-[14px] font-medium tracking-[-0.01em] text-[#5B606B]"
            >
              {name}
            </li>
          ))}
        </ul>

        <p className="mt-5 text-center text-[12px] text-[#5B606B]">
          {connectsWith.note}
        </p>
      </div>
    </FramedBand>
  );
}
