import { useState } from 'react';
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/src/components/ui/accordion';
import { MARKETING_CONFIG } from '@/src/lib/config';
import { ExampleTag, FramedBand, SectionEyebrow } from '../SectionFrame';

function StagePreview({ stageId }: { stageId: string }) {
  if (stageId === 'connect') {
    return (
      <div className="space-y-3">
        <div className="rounded-[8px] border border-[#E7E8EC] bg-[#FFFFFF] p-3.5">
          <p className="text-[11px] font-medium uppercase tracking-[0.08em] text-[#5B606B]">
            Domain verification
          </p>
          <p className="mt-1 font-mono text-[12px] text-[#16181D]">
            asimply-verify=dns-txt-token-example
          </p>
          <div className="mt-3 flex items-center justify-between text-[12px]">
            <span className="text-[#5B606B]">Verification status</span>
            <span className="font-medium text-[#16181D]">Not verified yet</span>
          </div>
        </div>
        <div className="grid grid-cols-3 gap-2">
          {['DNS TXT', 'HTML meta', 'Root file'].map((method) => (
            <div
              key={method}
              className="rounded-[7px] border border-[#E7E8EC] bg-[#FFFFFF] px-2.5 py-2 text-center text-[11px] font-medium text-[#5B606B]"
            >
              {method}
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (stageId === 'analyse') {
    return (
      <div className="space-y-2.5">
        {[
          'Technical crawl & canonicals',
          'Answer structure & headings',
          'JSON-LD schema validation',
          'Search Console telemetry sync',
        ].map((check) => (
          <div
            key={check}
            className="flex items-center justify-between rounded-[8px] border border-[#E7E8EC] bg-[#FFFFFF] px-3.5 py-2.5 text-[12px]"
          >
            <span className="text-[#16181D]">{check}</span>
            <div className="flex items-center gap-2">
              <div className="h-2 w-14 rounded-[3px] bg-[#E7E8EC]" />
              <span className="text-[11px] text-[#5B606B]">Not measured yet</span>
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (stageId === 'plan') {
    return (
      <div className="space-y-2.5">
        {[
          { task: 'Resolve duplicate canonical tags', priority: 'High impact' },
          { task: 'Add confirmed FAQPage schema', priority: 'Medium impact' },
          { task: 'Standardize missing H1 tags', priority: 'Low effort' },
        ].map((item) => (
          <div
            key={item.task}
            className="flex items-center justify-between gap-3 rounded-[8px] border border-[#E7E8EC] bg-[#FFFFFF] px-3.5 py-2.5 text-[12px]"
          >
            <span className="font-medium text-[#16181D]">{item.task}</span>
            <span className="rounded-[4px] border border-[#E7E8EC] bg-[#FAFAFB] px-2 py-0.5 text-[11px] text-[#5B606B] whitespace-nowrap shrink-0">
              {item.priority}
            </span>
          </div>
        ))}
      </div>
    );
  }

  if (stageId === 'approve') {
    return (
      <div className="space-y-3">
        <div className="rounded-[8px] border border-[#E7E8EC] bg-[#FFFFFF] p-3.5 font-mono text-[11px] leading-5">
          <div className="text-[#5B606B]">- &lt;meta name=&quot;description&quot; content=&quot;&quot; /&gt;</div>
          <div className="text-[#16181D]">+ &lt;meta name=&quot;description&quot; content=&quot;...&quot; /&gt;</div>
        </div>
        <div className="flex items-center justify-between rounded-[8px] border border-[#E7E8EC] bg-[#FFFFFF] px-3.5 py-2.5 text-[12px]">
          <span className="text-[#5B606B]">Sensitive rules require explicit approval</span>
          <span className="font-medium text-[#4F4FC4]">Gate active</span>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-2.5">
      <div className="rounded-[8px] border border-[#E7E8EC] bg-[#FFFFFF] p-3.5 text-[12px]">
        <div className="flex items-center justify-between">
          <span className="font-medium text-[#16181D]">Live page re-fetch</span>
          <span className="text-[11px] text-[#5B606B]">Awaiting execution</span>
        </div>
        <div className="mt-2.5 h-2 w-full rounded-[3px] bg-[#E7E8EC]" />
        <div className="mt-1.5 h-2 w-3/4 rounded-[3px] bg-[#E7E8EC]" />
      </div>
      <div className="rounded-[8px] border border-[#E7E8EC] bg-[#FFFFFF] px-3.5 py-2.5 text-[12px] text-[#5B606B]">
        Rollback snapshot stored in Audit Log before changes apply.
      </div>
    </div>
  );
}

export function HowItWorksSection() {
  const { howItWorks } = MARKETING_CONFIG;
  const [activeId, setActiveId] = useState<string>(howItWorks.stages[0].id);
  const currentStage =
    howItWorks.stages.find((stage) => stage.id === activeId) ?? howItWorks.stages[0];

  return (
    <FramedBand id="how-it-works">
      <div className="px-5 py-14 sm:px-10 sm:py-20 lg:px-14">
        <div className="max-w-[700px]">
          <SectionEyebrow>{howItWorks.eyebrow}</SectionEyebrow>
          <h2 className="mt-3 font-display text-[32px] font-semibold leading-[1.08] tracking-[-0.025em] text-[#16181D] sm:text-[44px] lg:text-[48px] [text-wrap:balance]">
            {howItWorks.title}
          </h2>
        </div>

        <div className="mt-10 grid grid-cols-1 gap-8 lg:grid-cols-12 lg:items-start">
          {/* Left: 5-stage Radix Accordion */}
          <div className="lg:col-span-6">
            <Accordion
              type="single"
              value={activeId}
              onValueChange={(value) => {
                if (value) setActiveId(value);
              }}
              className="border-t border-[#E7E8EC]"
            >
              {howItWorks.stages.map((stage) => (
                <AccordionItem
                  key={stage.id}
                  value={stage.id}
                  className="border-b border-[#E7E8EC]"
                >
                  <AccordionTrigger className="py-4 text-left text-[16px] font-semibold text-[#16181D] hover:text-[#5B5BD6] sm:text-[17px]">
                    <span className="flex items-center gap-3.5">
                      <span className="font-mono text-[12px] font-medium text-[#5B5BD6] tabular-nums">
                        {stage.step}
                      </span>
                      <span>{stage.title}</span>
                    </span>
                  </AccordionTrigger>
                  <AccordionContent className="pl-8 pr-4 text-[14px] leading-[1.65] text-[#5B606B]">
                    {stage.description}
                  </AccordionContent>
                </AccordionItem>
              ))}
            </Accordion>
          </div>

          {/* Right: Matching visual panel on soft lavender surface */}
          <div className="lg:col-span-6">
            <div className="rounded-[12px] border border-[#E7E8EC] bg-[#EEEEFB] p-5 sm:p-7">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-4">
                <div>
                  <span className="font-mono text-[11px] font-medium uppercase tracking-[0.1em] text-[#4F4FC4]">
                    Stage {currentStage.step}
                  </span>
                  <h3 className="mt-1 font-display text-[20px] font-semibold text-[#16181D]">
                    {currentStage.visualTitle}
                  </h3>
                  <p className="mt-0.5 text-[12px] text-[#5B606B]">
                    {currentStage.visualDetail}
                  </p>
                </div>
                <ExampleTag />
              </div>

              <StagePreview stageId={currentStage.id} />
            </div>
          </div>
        </div>
      </div>
    </FramedBand>
  );
}
