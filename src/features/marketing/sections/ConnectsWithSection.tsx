import { MARKETING_CONFIG } from '@/src/lib/config';
import { cn } from '@/src/lib/utils';
import { SITE_WIDTH } from '../MarketingSection';

export function ConnectsWithSection() {
  const { connectsWith } = MARKETING_CONFIG;
  return (
    <section aria-label={connectsWith.title} className="border-t border-line">
      <div className={cn(SITE_WIDTH, 'grid gap-4 py-10 md:grid-cols-[200px_minmax(0,1fr)]')}>
        <h2 className="text-base font-semibold text-primary">{connectsWith.title}</h2>
        <div>
          <ul className="flex flex-wrap gap-x-6 gap-y-2 text-base text-secondary">
            {connectsWith.providers.map((name) => <li key={name}>{name}</li>)}
          </ul>
          <p className="mt-3 text-xs text-muted">{connectsWith.note}</p>
        </div>
      </div>
    </section>
  );
}
