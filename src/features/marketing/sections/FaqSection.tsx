import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/src/components/ui/accordion';
import { MARKETING_CONFIG } from '@/src/lib/config';
import { cn } from '@/src/lib/utils';
import { SITE_WIDTH } from '../MarketingSection';

export function FaqSection() {
  const { faq } = MARKETING_CONFIG;
  return (
    <section id="faq" aria-label={faq.title} className="scroll-mt-14 border-t border-line">
      <div className={cn(SITE_WIDTH, 'grid gap-8 py-16 sm:py-24 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] lg:gap-16')}>
        <h2 className="text-3xl font-semibold tracking-tighter text-primary sm:text-4xl">{faq.title}</h2>
        <Accordion type="single" collapsible className="border-t border-line">
          {faq.items.map((item) => (
            <AccordionItem key={item.q} value={item.q}>
              <AccordionTrigger>{item.q}</AccordionTrigger>
              <AccordionContent className="pr-8">{item.a}</AccordionContent>
            </AccordionItem>
          ))}
        </Accordion>
      </div>
    </section>
  );
}
