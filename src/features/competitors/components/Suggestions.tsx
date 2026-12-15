import { Plus } from 'lucide-react';
import { Section } from '@/src/components/shared/Section';
import { Button } from '@/src/components/ui/button';
import { canAddMore, type CompetitorView, pendingSuggestions } from '../view';

/** Competitor addresses from the business context that nobody has confirmed here yet. Nothing is read until one is added. */
export function Suggestions({ view }: { view: CompetitorView }) {
  const items = pendingSuggestions(view.overview, view.domain);
  if (items.length === 0) return null;
  return (
    <Section title="From your business context" description="Your team listed these websites during setup. Add the ones you want compared; the others are not read.">
      <ul className="divide-y divide-line rounded-lg border border-line">
        {items.map((item) => (
          <li key={item.domain} className="flex items-center justify-between gap-4 px-4 py-2.5 text-sm">
            <span className="min-w-0 break-all text-primary">{item.domain}</span>
            {view.canEdit && (
              <Button size="sm" variant="outline" disabled={!canAddMore(view.overview)} onClick={() => view.onAdd(item.url)}>
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />Add<span className="sr-only"> {item.domain}</span>
              </Button>
            )}
          </li>
        ))}
      </ul>
    </Section>
  );
}
