import { Link } from 'react-router-dom';
import { Check } from 'lucide-react';
import { APP_CONFIG, MARKETING_CONFIG } from '@/src/lib/config';
import { FramedBand, SectionEyebrow } from '../SectionFrame';

export function PricingSection() {
  const { pricing } = MARKETING_CONFIG;

  return (
    <FramedBand id="pricing">
      <div className="px-5 py-14 sm:px-10 sm:py-20 lg:px-14">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="max-w-[680px]">
            <SectionEyebrow>{pricing.eyebrow}</SectionEyebrow>
            <h2 className="mt-3 font-display text-[32px] font-semibold leading-[1.08] tracking-[-0.025em] text-[#16181D] sm:text-[44px] lg:text-[48px] [text-wrap:balance]">
              {pricing.title}
            </h2>
          </div>
          <p className="text-[12px] font-medium text-[#5B606B]">
            {APP_CONFIG.pricingDisclaimer}
          </p>
        </div>

        <div className="mt-10 grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4">
          {APP_CONFIG.plans.map((plan) => (
            <div
              key={plan.id}
              className={`flex flex-col justify-between rounded-[12px] border p-6 ${
                plan.highlighted
                  ? 'border-[#5B5BD6] bg-[#FAFAFB]'
                  : 'border-[#E7E8EC] bg-[#FFFFFF]'
              }`}
            >
              <div>
                <h3 className="font-display text-[18px] font-semibold text-[#16181D]">
                  {plan.name}
                </h3>
                <p className="mt-1 min-h-[38px] text-[13px] leading-[1.45] text-[#5B606B]">
                  {plan.audience}
                </p>

                <div className="mt-5 border-b border-[#E7E8EC] pb-5">
                  <span className="font-display text-[30px] font-semibold tracking-[-0.02em] text-[#16181D] tabular-nums">
                    {plan.priceLabel}
                  </span>
                </div>

                {/* Explicit plan limits from config */}
                <dl className="mt-4 space-y-2 border-b border-[#E7E8EC] pb-4 text-[12px]">
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-[#5B606B]">Websites</dt>
                    <dd className="font-medium text-[#16181D] tabular-nums">
                      {plan.limits.websites}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-[#5B606B]">Pages crawled</dt>
                    <dd className="font-medium text-[#16181D] tabular-nums">
                      {plan.limits.pagesPerCrawl.toLocaleString()}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-[#5B606B]">AI checks / mo</dt>
                    <dd className="font-medium text-[#16181D] tabular-nums">
                      {plan.limits.aiVisibilityChecksPerMonth.toLocaleString()}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-[#5B606B]">Tasks / mo</dt>
                    <dd className="font-medium text-[#16181D] tabular-nums">
                      {plan.limits.optimizationTasksPerMonth.toLocaleString()}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-[#5B606B]">Team members</dt>
                    <dd className="font-medium text-[#16181D] tabular-nums">
                      {plan.limits.teamMembers}
                    </dd>
                  </div>
                </dl>

                <ul className="mt-4 space-y-2 text-[13px] leading-[1.45] text-[#5B606B]">
                  {plan.features.map((feature) => (
                    <li key={feature} className="flex items-start gap-2">
                      <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#5B5BD6]" />
                      <span>{feature}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="mt-6">
                <Link
                  to={plan.ctaHref}
                  className={`inline-flex h-10 w-full items-center justify-center rounded-[7px] px-4 text-[14px] font-medium whitespace-nowrap transition-colors ${
                    plan.highlighted
                      ? 'bg-[#5B5BD6] text-white hover:bg-[#4F4FC4]'
                      : 'border border-[#E7E8EC] bg-[#FFFFFF] text-[#16181D] hover:bg-[#FAFAFB]'
                  }`}
                >
                  {plan.ctaLabel}
                </Link>
              </div>
            </div>
          ))}
        </div>
      </div>
    </FramedBand>
  );
}
