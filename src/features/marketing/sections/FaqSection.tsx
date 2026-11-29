import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/src/components/ui/accordion';
import { MARKETING_CONFIG } from '@/src/lib/config';
import { FramedBand, SectionEyebrow } from '../SectionFrame';

export function FaqSection() {
  const { faq } = MARKETING_CONFIG;

  return (
    <FramedBand id="faq">
      <div className="px-5 py-14 sm:px-10 sm:py-20 lg:px-14">
        <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
          <div className="lg:col-span-4">
            <SectionEyebrow>{faq.eyebrow}</SectionEyebrow>
            <h2 className="mt-3 font-display text-[32px] font-semibold leading-[1.08] tracking-[-0.025em] text-[#16181D] sm:text-[42px] [text-wrap:balance]">
              {faq.title}
            </h2>
          </div>

          <div className="lg:col-span-8">
            <Accordion type="single" collapsible className="border-t border-[#E7E8EC]">
              {faq.items.map((item, idx) => (
                <AccordionItem
                  key={item.q}
                  value={`faq-${idx}`}
                  className="border-b border-[#E7E8EC]"
                >
                  <AccordionTrigger className="py-4 text-left text-[15px] font-semibold text-[#16181D] hover:text-[#5B5BD6] sm:text-[16px]">
                    {item.q}
                  </AccordionTrigger>
                  <AccordionContent className="pr-4 text-[14px] leading-[1.65] text-[#5B606B]">
                    {item.a}
                  </AccordionContent>
                </AccordionItem>
              ))}
            </Accordion>
          </div>
        </div>
      </div>
    </FramedBand>
  );
}
