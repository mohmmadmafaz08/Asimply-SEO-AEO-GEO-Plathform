import { FormEvent, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowDown, ArrowRight, Check, FileCheck2, Globe, LayoutGrid, Search, ShieldCheck, Sparkles } from 'lucide-react';
import { APP_CONFIG, MARKETING_CONFIG } from '@/src/lib/config';
import { EstimateTag, ExampleTag, FramedBand, SectionEyebrow } from '../SectionFrame';

export function HeroSection() {
  const [website, setWebsite] = useState('');
  const navigate = useNavigate();
  const { hero } = MARKETING_CONFIG;

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const cleaned = website.trim();
    if (cleaned) {
      navigate(`/signup?website=${encodeURIComponent(cleaned)}`);
    } else {
      navigate(MARKETING_CONFIG.navbar.ctaHref);
    }
  };

  return (
    <FramedBand className="border-t border-[#E7E8EC]">
      {/* Upper editorial hero */}
      <div className="px-5 pt-14 pb-12 sm:px-10 sm:pt-20 sm:pb-16 lg:px-14 marketing-fade-up">
        <div className="mx-auto max-w-[820px] text-center">
          <SectionEyebrow>{hero.eyebrow}</SectionEyebrow>
          <h1 className="mt-4 font-display text-[40px] font-semibold leading-[1.04] tracking-[-0.03em] text-[#16181D] sm:text-[56px] lg:text-[68px] [text-wrap:balance]">
            {hero.headline}
          </h1>
          <p className="mx-auto mt-5 max-w-[600px] text-[16px] leading-[1.6] text-[#5B606B] sm:text-[18px]">
            {hero.subheadline}
          </p>

          <form
            onSubmit={handleSubmit}
            className="mx-auto mt-8 flex max-w-[500px] flex-col gap-2.5 sm:flex-row sm:items-center"
          >
            <label htmlFor="hero-website-input" className="sr-only">
              Website domain
            </label>
            <input
              id="hero-website-input"
              type="text"
              value={website}
              onChange={(e) => setWebsite(e.target.value)}
              placeholder={hero.inputPlaceholder}
              className="h-11 flex-1 rounded-[7px] border border-[#E7E8EC] bg-[#FAFAFB] px-3.5 text-[14px] text-[#16181D] placeholder:text-[#8A8F9B] focus:border-[#5B5BD6] focus:bg-[#FFFFFF] focus:outline-none"
            />
            <button
              type="submit"
              className="inline-flex h-11 items-center justify-center gap-2 rounded-[7px] bg-[#5B5BD6] px-5 text-[14px] font-medium text-white whitespace-nowrap shrink-0 transition-colors hover:bg-[#4F4FC4] cursor-pointer"
            >
              {hero.primaryCtaLabel}
              <ArrowRight className="h-4 w-4" />
            </button>
          </form>

          <div className="mt-4 flex items-center justify-center">
            <a
              href="#how-it-works"
              className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[#5B606B] transition-colors hover:text-[#16181D]"
            >
              {hero.secondaryCtaLabel}
              <ArrowDown className="h-3.5 w-3.5" />
            </a>
          </div>
        </div>
      </div>

      {/* Lower soft-lavender band with framed dark workspace mockup */}
      <div className="marketing-lavender-band border-t border-[#E7E8EC] px-4 py-8 sm:px-10 sm:py-12 lg:px-14">
        <div className="mx-auto max-w-[1040px] rounded-[16px] bg-[#16181D] p-2.5 sm:p-4 border border-[#262932]">
          {/* Window chrome */}
          <div className="flex items-center justify-between px-2 pb-2.5 pt-0.5 text-[11px] text-[#9DA3B0]">
            <div className="flex items-center gap-2">
              <span className="font-mono text-[#D2D5DD]">{APP_CONFIG.productName} Workspace</span>
              <span className="text-[#5B606B]">/</span>
              <span className="font-mono text-[#9DA3B0]">example-site.com</span>
            </div>
            <ExampleTag label={hero.mockupLabel} dark />
          </div>

          {/* Product UI surface */}
          <div className="overflow-hidden rounded-[10px] border border-[#E7E8EC] bg-[#FFFFFF] text-[#16181D]">
            <div className="grid grid-cols-1 md:grid-cols-[200px_1fr]">
              {/* Compact sidebar */}
              <div className="hidden md:flex flex-col justify-between border-r border-[#E7E8EC] bg-[#FAFAFB] p-3.5">
                <div className="space-y-1">
                  <div className="mb-3 flex items-center gap-2 px-2 py-1 text-[12px] font-semibold text-[#16181D]">
                    <Globe className="h-3.5 w-3.5 text-[#5B5BD6]" />
                    <span>Project Overview</span>
                  </div>
                  {[
                    { icon: LayoutGrid, label: 'Overview', active: true },
                    { icon: Search, label: 'SEO Audits', active: false },
                    { icon: FileCheck2, label: 'AEO Readiness', active: false },
                    { icon: Sparkles, label: 'AI Visibility', active: false },
                    { icon: ShieldCheck, label: 'AI Autopilot', active: false },
                  ].map((item) => {
                    const Icon = item.icon;
                    return (
                      <div
                        key={item.label}
                        className={`flex items-center gap-2 rounded-[6px] px-2.5 py-1.5 text-[12px] font-medium ${
                          item.active
                            ? 'bg-[#EEEEFB] text-[#4F4FC4]'
                            : 'text-[#5B606B]'
                        }`}
                      >
                        <Icon className="h-3.5 w-3.5 shrink-0" />
                        <span>{item.label}</span>
                      </div>
                    );
                  })}
                </div>
                <div className="rounded-[6px] border border-[#E7E8EC] bg-[#FFFFFF] p-2.5 text-[11px] text-[#5B606B]">
                  <p className="font-medium text-[#16181D]">Verification</p>
                  <p className="mt-0.5 text-[#5B606B]">DNS TXT pending</p>
                </div>
              </div>

              {/* Main workspace preview */}
              <div className="p-4 sm:p-6">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E7E8EC] pb-3.5">
                  <div>
                    <p className="text-[11px] font-medium uppercase tracking-[0.1em] text-[#5B606B]">
                      Workspace preview
                    </p>
                    <p className="mt-0.5 text-[15px] font-semibold text-[#16181D]">
                      Search &amp; AI readiness summary
                    </p>
                  </div>
                  <ExampleTag label={hero.mockupLabel} />
                </div>

                {/* 3 empty-state / placeholder score cards */}
                <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div className="rounded-[10px] border border-[#E7E8EC] bg-[#FAFAFB] p-3.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[12px] font-medium text-[#5B606B]">Technical SEO</span>
                      <span className="text-[11px] text-[#5B606B]">Measured</span>
                    </div>
                    <p className="mt-2.5 text-[14px] font-semibold text-[#16181D]">Not measured yet</p>
                    <div className="mt-3 h-2 w-full rounded-[3px] bg-[#E7E8EC]" />
                    <div className="mt-1.5 h-2 w-2/3 rounded-[3px] bg-[#E7E8EC]" />
                  </div>

                  <div className="rounded-[10px] border border-[#E7E8EC] bg-[#FAFAFB] p-3.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[12px] font-medium text-[#5B606B]">AEO Readiness</span>
                      <span className="text-[11px] text-[#5B606B]">Crawl audit</span>
                    </div>
                    <p className="mt-2.5 text-[14px] font-semibold text-[#16181D]">Not measured yet</p>
                    <div className="mt-3 h-2 w-full rounded-[3px] bg-[#E7E8EC]" />
                    <div className="mt-1.5 h-2 w-3/4 rounded-[3px] bg-[#E7E8EC]" />
                  </div>

                  <div className="rounded-[10px] border border-[#E7E8EC] bg-[#FAFAFB] p-3.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[12px] font-medium text-[#5B606B]">AI Visibility</span>
                      <EstimateTag />
                    </div>
                    <p className="mt-2.5 text-[14px] font-semibold text-[#16181D]">Not measured yet</p>
                    <div className="mt-3 h-2 w-full rounded-[3px] bg-[#E7E8EC]" />
                    <div className="mt-1.5 h-2 w-1/2 rounded-[3px] bg-[#E7E8EC]" />
                  </div>
                </div>

                {/* Approval gate diff card */}
                <div className="mt-4 rounded-[10px] border border-[#E7E8EC] bg-[#FFFFFF] p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="text-[13px] font-semibold text-[#16181D]">
                        Pending approval: Meta title update
                      </span>
                      <span className="rounded-[4px] border border-[#E7E8EC] bg-[#FAFAFB] px-2 py-0.5 text-[11px] text-[#5B606B]">
                        /pricing
                      </span>
                    </div>
                    <span className="text-[11px] font-medium text-[#4F4FC4]">Approval gate active</span>
                  </div>

                  <div className="mt-3 overflow-x-auto rounded-[8px] border border-[#E7E8EC] bg-[#FAFAFB] p-3 font-mono text-[12px] leading-6">
                    <div className="text-[#5B606B]">
                      <span className="mr-2 inline-block select-none text-[#8A8F9B]">-</span>
                      &lt;title&gt;Pricing | Example Co&lt;/title&gt;
                    </div>
                    <div className="text-[#16181D]">
                      <span className="mr-2 inline-block select-none text-[#5B5BD6]">+</span>
                      &lt;title&gt;Plans &amp; Crawl Limits | Example Co&lt;/title&gt;
                    </div>
                  </div>

                  <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
                    <span className="text-[12px] text-[#5B606B]">
                      Live re-fetch runs after approval to verify tag application.
                    </span>
                    <div className="flex items-center gap-2">
                      <span className="inline-flex h-7 items-center rounded-[6px] border border-[#E7E8EC] bg-[#FAFAFB] px-3 text-[12px] font-medium text-[#5B606B]">
                        Reject
                      </span>
                      <span className="inline-flex h-7 items-center gap-1 rounded-[6px] bg-[#5B5BD6] px-3 text-[12px] font-medium text-white">
                        <Check className="h-3 w-3" />
                        Approve change
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </FramedBand>
  );
}
