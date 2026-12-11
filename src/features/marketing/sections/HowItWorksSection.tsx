import { MARKETING_CONFIG } from '@/src/lib/config';
import { cn } from '@/src/lib/utils';
import { SITE_WIDTH } from '../MarketingSection';

export function HowItWorksSection() {
  const { howItWorks } = MARKETING_CONFIG;
  return (
    <section id="how-it-works" aria-label={howItWorks.title} className="scroll-mt-14 border-t border-line bg-subtle">
      <div className={cn(SITE_WIDTH, 'grid gap-10 py-16 sm:py-24 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] lg:gap-16')}>
        <h2 className="self-start text-3xl font-semibold tracking-tighter text-primary sm:text-4xl lg:sticky lg:top-28">{howItWorks.title}</h2>
        <ol className="space-y-9">
          {howItWorks.stages.map((stage, index) => (
            <li key={stage.id} className="flex gap-5">
              <span aria-hidden="true" className="w-5 shrink-0 pt-0.5 font-mono text-sm tabular-nums text-muted">{index + 1}</span>
              <div>
                <h3 className="text-lg font-semibold text-primary">{stage.title}</h3>
                <p className="mt-1.5 text-base text-secondary">{stage.description}</p>
              </div>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
