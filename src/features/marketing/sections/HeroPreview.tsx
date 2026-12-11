import { type Tone, StatusText } from '@/src/components/shared/Dot';
import { ExampleLabel } from '../MarketingSection';

const ISSUES: { severity: string; tone: Tone; title: string; page: string }[] = [
  { severity: 'Critical', tone: 'critical', title: 'Page blocked from indexing by a noindex tag', page: '/pricing' },
  { severity: 'High', tone: 'high', title: 'Canonical tag points to a different page', page: '/features' },
  { severity: 'Medium', tone: 'medium', title: 'Meta description is missing', page: '/about' },
];

function Change({ sign, children }: { sign: '-' | '+'; children: string }) {
  return (
    <p className={sign === '+' ? 'text-primary' : 'text-muted'}>
      <span aria-hidden="true" className="mr-2 select-none">{sign}</span>
      <span className="sr-only">{sign === '+' ? 'After: ' : 'Before: '}</span>
      {children}
    </p>
  );
}

/** A still picture of an audit finding and its proposed change. Invented example site, no scores or results. */
export function HeroPreview({ label }: { label: string }) {
  return (
    <figure aria-label={label} className="overflow-hidden rounded-lg border border-strong bg-surface shadow-md">
      <div className="flex items-center justify-between gap-3 border-b border-line bg-subtle px-4 py-2.5 sm:px-5">
        <span className="truncate font-mono text-xs text-secondary">example-site.com</span>
        <ExampleLabel>{label}</ExampleLabel>
      </div>
      <div className="grid lg:grid-cols-2">
        <div className="p-4 sm:p-5">
          <p className="text-base font-semibold text-primary">Fix first</p>
          <ul className="mt-3 divide-y divide-line border-y border-line">
            {ISSUES.map((issue) => (
              <li key={issue.title} className="flex items-baseline gap-3 py-2.5 text-sm">
                <StatusText tone={issue.tone} className="w-16 shrink-0">{issue.severity}</StatusText>
                <span className="min-w-0 flex-1 text-primary">{issue.title}</span>
                <span className="shrink-0 font-mono text-xs text-muted max-sm:hidden">{issue.page}</span>
              </li>
            ))}
          </ul>
        </div>
        <div className="border-t border-line p-4 sm:p-5 lg:border-l lg:border-t-0">
          <p className="text-base font-semibold text-primary">Proposed change</p>
          <p className="mt-3 text-sm text-secondary">Add a meta description to <span className="font-mono text-xs">/about</span></p>
          <div className="mt-3 space-y-1 break-words rounded-md bg-subtle p-3 font-mono text-xs">
            <Change sign="-">{'<meta name="description" content="">'}</Change>
            <Change sign="+">{'<meta name="description" content="Who we are and how we work.">'}</Change>
          </div>
          <p className="mt-3 text-xs text-muted">Waiting for approval. Nothing changes on the website until then.</p>
        </div>
      </div>
    </figure>
  );
}
