import { MARKETING_CONFIG } from '@/src/lib/config';
import { EstimateTag, ExampleTag, FramedBand, SectionEyebrow } from '../SectionFrame';

export function CapabilitiesBentoSection() {
  const { capabilities } = MARKETING_CONFIG;
  const [seo, aeo, geo] = capabilities.items;

  return (
    <FramedBand id="product">
      <div className="px-5 py-14 sm:px-10 sm:py-20 lg:px-14">
        <div className="max-w-[720px]">
          <SectionEyebrow>{capabilities.eyebrow}</SectionEyebrow>
          <h2 className="mt-3 font-display text-[32px] font-semibold leading-[1.08] tracking-[-0.025em] text-[#16181D] sm:text-[44px] lg:text-[48px] [text-wrap:balance]">
            {capabilities.title}
          </h2>
        </div>

        {/* Asymmetric bento grid */}
        <div className="mt-10 grid grid-cols-1 gap-5 lg:grid-cols-12">
          {/* Card 1: SEO (7 columns) */}
          <article className="flex flex-col justify-between rounded-[12px] border border-[#E7E8EC] bg-[#FFFFFF] p-6 sm:p-7 lg:col-span-7">
            <div>
              <div className="flex items-center justify-between gap-2">
                <SectionEyebrow>{seo.label}</SectionEyebrow>
                <ExampleTag />
              </div>
              <h3 className="mt-3 font-display text-[22px] font-semibold leading-[1.2] tracking-[-0.02em] text-[#16181D] sm:text-[26px]">
                {seo.title}
              </h3>
              <p className="mt-2.5 max-w-[520px] text-[15px] leading-[1.6] text-[#5B606B]">
                {seo.description}
              </p>
            </div>

            {/* UI snippet: Crawl checklist without fake scores */}
            <div className="mt-6 rounded-[10px] border border-[#E7E8EC] bg-[#FAFAFB] p-4">
              <div className="flex items-center justify-between border-b border-[#E7E8EC] pb-2.5 text-[12px]">
                <span className="font-medium text-[#16181D]">Site crawl diagnostics</span>
                <span className="text-[#5B606B]">Not measured yet</span>
              </div>
              <div className="mt-3 space-y-2.5">
                {['Indexability & robots rules', 'Canonical tag consistency', 'Meta titles & H1 coverage'].map(
                  (row) => (
                    <div
                      key={row}
                      className="flex items-center justify-between gap-4 rounded-[7px] border border-[#E7E8EC] bg-[#FFFFFF] px-3 py-2 text-[12px]"
                    >
                      <span className="text-[#16181D]">{row}</span>
                      <div className="flex items-center gap-2 shrink-0">
                        <div className="h-2 w-16 rounded-[3px] bg-[#E7E8EC]" />
                        <span className="text-[11px] text-[#5B606B]">Pending</span>
                      </div>
                    </div>
                  )
                )}
              </div>
            </div>
          </article>

          {/* Card 2: AEO (5 columns) */}
          <article className="flex flex-col justify-between rounded-[12px] border border-[#E7E8EC] bg-[#FAFAFB] p-6 sm:p-7 lg:col-span-5">
            <div>
              <div className="flex items-center justify-between gap-2">
                <SectionEyebrow>{aeo.label}</SectionEyebrow>
                <ExampleTag />
              </div>
              <h3 className="mt-3 font-display text-[22px] font-semibold leading-[1.2] tracking-[-0.02em] text-[#16181D] sm:text-[26px]">
                {aeo.title}
              </h3>
              <p className="mt-2.5 text-[15px] leading-[1.6] text-[#5B606B]">
                {aeo.description}
              </p>
            </div>

            {/* UI snippet: Schema & confirmed fact draft */}
            <div className="mt-6 rounded-[10px] border border-[#E7E8EC] bg-[#FFFFFF] p-4">
              <div className="flex items-center justify-between text-[12px]">
                <span className="font-medium text-[#16181D]">JSON-LD &amp; FAQ facts</span>
                <span className="text-[#4F4FC4]">Draft template</span>
              </div>
              <pre className="mt-3 overflow-x-auto rounded-[7px] border border-[#E7E8EC] bg-[#FAFAFB] p-3 font-mono text-[11px] leading-5 text-[#16181D]">
{`{
  "@type": "FAQPage",
  "mainEntity": [/* Confirmed team facts */]
}`}
              </pre>
              <div className="mt-3 flex items-center justify-between text-[11px] text-[#5B606B]">
                <span>Answer structure readiness</span>
                <span>Not measured yet</span>
              </div>
            </div>
          </article>

          {/* Card 3: GEO (Full-width dark contrast card) */}
          <article className="rounded-[12px] border border-[#262932] bg-[#16181D] p-6 text-white sm:p-8 lg:col-span-12">
            <div className="grid grid-cols-1 gap-8 lg:grid-cols-12 lg:items-center">
              <div className="lg:col-span-5">
                <div className="flex flex-wrap items-center gap-2">
                  <SectionEyebrow dark>{geo.label}</SectionEyebrow>
                  <EstimateTag dark />
                  <ExampleTag dark />
                </div>
                <h3 className="mt-3 font-display text-[24px] font-semibold leading-[1.18] tracking-[-0.02em] text-white sm:text-[30px]">
                  {geo.title}
                </h3>
                <p className="mt-3 text-[15px] leading-[1.6] text-[#B5BAC6]">
                  {geo.description}
                </p>
                <p className="mt-4 text-[12px] text-[#9DA3B0]">
                  Every run displays provider model, test date, exact prompt, and sample count.
                </p>
              </div>

              <div className="lg:col-span-7">
                <div className="rounded-[10px] border border-[#2B2F3A] bg-[#1D2028] p-4 sm:p-5">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#2B2F3A] pb-3 text-[12px]">
                    <span className="font-mono text-[#D2D5DD]">
                      Prompt: &ldquo;Which platforms govern SEO and AI visibility workflows?&rdquo;
                    </span>
                    <EstimateTag dark />
                  </div>

                  <div className="mt-3.5 space-y-2.5">
                    {[
                      { provider: 'OpenAI', model: 'gpt-4.1-mini' },
                      { provider: 'Google Gemini', model: 'gemini-2.5-flash' },
                      { provider: 'Perplexity', model: 'sonar-pro' },
                    ].map((row) => (
                      <div
                        key={row.provider}
                        className="flex flex-wrap items-center justify-between gap-3 rounded-[8px] border border-[#2B2F3A] bg-[#16181D] px-3.5 py-2.5 text-[12px]"
                      >
                        <div className="flex items-center gap-2.5">
                          <span className="font-medium text-white">{row.provider}</span>
                          <span className="font-mono text-[11px] text-[#9DA3B0]">{row.model}</span>
                        </div>
                        <div className="flex items-center gap-3">
                          <div className="h-2 w-20 rounded-[3px] bg-[#2B2F3A]" />
                          <span className="text-[11px] text-[#9DA3B0]">Not measured yet</span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </article>
        </div>
      </div>
    </FramedBand>
  );
}
