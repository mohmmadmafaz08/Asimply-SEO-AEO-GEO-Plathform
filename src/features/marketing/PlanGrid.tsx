import { Link } from 'react-router-dom';
import { Check } from 'lucide-react';
import { Button } from '@/src/components/ui/button';
import { APP_CONFIG } from '@/src/lib/config';

/** The four plans as one divided panel, so prices and features line up. */
export function PlanGrid({ heading: Heading = 'h3' }: { heading?: 'h2' | 'h3' }) {
  return (
    <div className="grid gap-px overflow-hidden rounded-lg border border-line bg-track md:grid-cols-2 lg:grid-cols-4">
      {APP_CONFIG.plans.map((plan) => (
        <div key={plan.id} className="flex flex-col bg-surface p-6">
          <Heading className="text-lg font-semibold text-primary">{plan.name}</Heading>
          <p className="mt-1 text-sm text-secondary lg:min-h-10">{plan.audience}</p>
          <p className="mt-5 text-2xl font-semibold tracking-tight tabular-nums text-primary">{plan.priceLabel}</p>
          <ul className="mb-6 mt-5 space-y-2 text-sm text-secondary">
            {plan.features.map((feature) => (
              <li key={feature} className="flex items-start gap-2">
                <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted" aria-hidden="true" />
                {feature}
              </li>
            ))}
          </ul>
          <Button asChild size="lg" variant={plan.highlighted ? 'default' : 'outline'} className="mt-auto">
            <Link to={plan.ctaHref} aria-label={`${plan.ctaLabel}, ${plan.name} plan`}>{plan.ctaLabel}</Link>
          </Button>
        </div>
      ))}
    </div>
  );
}
