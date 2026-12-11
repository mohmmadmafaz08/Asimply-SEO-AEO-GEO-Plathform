import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '@/src/components/ui/button';
import { SITE_WIDTH } from '@/src/features/marketing/MarketingSection';
import { PlanGrid } from '@/src/features/marketing/PlanGrid';
import { APP_CONFIG, type PlanDefinition } from '@/src/lib/config';
import { cn, formatNumber } from '@/src/lib/utils';
import { JOURNEY, MODULES } from './subpageContent';

function SubpageFrame({ title, description, children }: { title: string; description: ReactNode; children: ReactNode }) {
  return (
    <div className={cn(SITE_WIDTH, 'pb-20 pt-14 sm:pb-28 sm:pt-20')}>
      <h1 className="text-4xl font-semibold tracking-tighter text-primary sm:text-5xl">{title}</h1>
      <p className="mt-4 max-w-2xl text-lg text-secondary">{description}</p>
      <div className="mt-12">{children}</div>
    </div>
  );
}

export function FeaturesView() {
  return (
    <SubpageFrame
      title="Platform capabilities"
      description="Built for teams that want verifiable technical fixes, grounded answers, and transparent measurement across every search surface."
    >
      <div className="divide-y divide-line border-y border-line">
        {MODULES.map((module) => (
          <section key={module.title} aria-label={module.title} className="grid gap-5 py-8 md:grid-cols-2 md:gap-12">
            <div>
              <h2 className="text-xl font-semibold tracking-tight text-primary">{module.title}</h2>
              <p className="mt-2 text-base text-secondary">{module.summary}</p>
            </div>
            <ul className="list-disc space-y-2 pl-4 text-base text-secondary marker:text-muted">
              {module.bullets.map((bullet) => <li key={bullet}>{bullet}</li>)}
            </ul>
          </section>
        ))}
      </div>
      <Button asChild size="lg" className="mt-10"><Link to="/signup">Start Free</Link></Button>
    </SubpageFrame>
  );
}

export function HowItWorksView() {
  return (
    <SubpageFrame
      title={`How ${APP_CONFIG.productName} works`}
      description="Five structured stages from domain verification to verified production changes."
    >
      <ol className="max-w-3xl divide-y divide-line border-y border-line">
        {JOURNEY.map((item, index) => (
          <li key={item.title} className="flex gap-5 py-6">
            <span aria-hidden="true" className="w-5 shrink-0 pt-0.5 font-mono text-sm tabular-nums text-muted">{index + 1}</span>
            <div>
              <h2 className="text-lg font-semibold text-primary">{item.title}</h2>
              <p className="mt-1.5 text-base text-secondary">{item.detail}</p>
            </div>
          </li>
        ))}
      </ol>
      <p className="mt-6 max-w-3xl text-sm text-secondary">Crawls never alter pages, and destructive actions are never automated.</p>
    </SubpageFrame>
  );
}

const QUOTAS: { label: string; key: keyof PlanDefinition['limits'] }[] = [
  { label: 'Verified websites', key: 'websites' },
  { label: 'Pages per crawl', key: 'pagesPerCrawl' },
  { label: 'AI visibility checks per month', key: 'aiVisibilityChecksPerMonth' },
  { label: 'Optimization tasks per month', key: 'optimizationTasksPerMonth' },
  { label: 'Team members', key: 'teamMembers' },
];

export function PricingView() {
  return (
    <SubpageFrame
      title="Pricing"
      description={`Choose a workspace tier sized to your websites, crawl depth, and monthly AI prompt samples. ${APP_CONFIG.pricingDisclaimer}`}
    >
      <PlanGrid heading="h2" />
      <h2 className="mt-16 text-xl font-semibold tracking-tight text-primary">Plan limits</h2>
      <div className="relative mt-4 overflow-x-auto" tabIndex={0} role="region" aria-label="Plan limits">
        <table className="w-full min-w-[600px] text-sm">
          <thead>
            <tr className="border-b border-strong text-right text-secondary">
              <th scope="col" className="py-2.5 pr-4 text-left font-medium">Limit</th>
              {APP_CONFIG.plans.map((plan) => <th key={plan.id} scope="col" className="py-2.5 pl-4 font-medium">{plan.name}</th>)}
            </tr>
          </thead>
          <tbody className="divide-y divide-line border-b border-line">
            {QUOTAS.map((quota) => (
              <tr key={quota.key}>
                <th scope="row" className="py-2.5 pr-4 text-left font-normal text-primary">{quota.label}</th>
                {APP_CONFIG.plans.map((plan) => (
                  <td key={plan.id} className="py-2.5 pl-4 text-right tabular-nums text-primary">{formatNumber(plan.limits[quota.key])}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </SubpageFrame>
  );
}
