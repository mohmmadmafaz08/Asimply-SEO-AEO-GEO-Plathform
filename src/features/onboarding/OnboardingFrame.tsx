import type { ReactNode } from 'react';
import { BrandMark } from '@/src/components/shared/BrandMark';
import type { OnboardingStep } from '@/src/features/workspace/progress';
import { cn } from '@/src/lib/utils';

const STEPS: { id: OnboardingStep; label: string }[] = [
  { id: 'organization', label: 'Organization' },
  { id: 'website', label: 'Website URL' },
  { id: 'verify', label: 'Verify ownership' },
  { id: 'context', label: 'Business context' },
];

function Stepper({ current }: { current: OnboardingStep }) {
  const currentIndex = STEPS.findIndex((step) => step.id === current);
  return (
    <div className="mb-8">
      <ol className="grid grid-cols-4 gap-2" aria-label="Setup progress">
        {STEPS.map((step, index) => {
          const active = index === currentIndex;
          const done = index < currentIndex;
          return (
            <li key={step.id} aria-current={active ? 'step' : undefined}
              className={cn('border-t-2 pt-2 text-xs', active || done ? 'border-accent' : 'border-strong', active ? 'font-medium text-primary' : 'text-muted')}>
              <span className="max-sm:sr-only">{step.label}</span>
              {done && <span className="sr-only"> (completed)</span>}
            </li>
          );
        })}
      </ol>
      <p className="text-xs text-muted sm:hidden" aria-hidden="true">Step {currentIndex + 1} of {STEPS.length}</p>
    </div>
  );
}

/** The page around every setup step: brand, progress and an optional way back to a configured workspace. */
export function OnboardingFrame({ step, action, children }: { step: OnboardingStep; action?: ReactNode; children: ReactNode }) {
  return (
    <div className="min-h-dvh bg-body text-primary">
      <header className="flex h-14 items-center justify-between border-b border-line px-4 sm:px-6">
        <BrandMark size="sm" />
        {action}
      </header>
      <main className="mx-auto max-w-xl px-4 pb-16 pt-8 sm:pt-12">
        <Stepper current={step} />
        {children}
      </main>
    </div>
  );
}

/** One setup step: its h1, what it is for, then the form. */
export function OnboardingStepSection({ title, meta, description, children }: {
  title: string; meta?: ReactNode; description: ReactNode; children: ReactNode;
}) {
  return (
    <>
      <div className="mb-6">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h1 className="text-xl font-semibold tracking-tight text-primary">{title}</h1>
          {meta}
        </div>
        <p className="mt-1 text-sm text-secondary">{description}</p>
      </div>
      {children}
    </>
  );
}
