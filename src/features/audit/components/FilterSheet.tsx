import type { ComponentProps } from 'react';
import { SlidersHorizontal } from 'lucide-react';
import { Button } from '@/src/components/ui/button';
import { Sheet, SheetBody, SheetClose, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from '@/src/components/ui/sheet';
import { FacetRail } from './FacetRail';

type Props = ComponentProps<typeof FacetRail> & { active: number };

/**
 * The filter rail in a sheet, for screens narrower than 1280 px. Filters apply as they are chosen (the list behind
 * updates); the footer closes the sheet with the exact number of matching findings.
 */
export function FilterSheet({ active, ...rail }: Props) {
  const total = rail.facets.data?.total;
  return (
    <Sheet>
      <SheetTrigger asChild>
        <Button size="sm" variant="outline" className="h-8 xl:hidden">
          <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
          Filters{active > 0 && <span className="tabular-nums"> ({active})</span>}
        </Button>
      </SheetTrigger>
      <SheetContent side="left" className="max-w-[340px]" aria-describedby={undefined}>
        <SheetHeader><SheetTitle>Filter findings</SheetTitle></SheetHeader>
        <SheetBody><FacetRail {...rail} /></SheetBody>
        <div className="border-t border-[var(--border)] px-6 py-3">
          <SheetClose asChild>
            <Button className="w-full" size="sm">{total === undefined ? 'Show findings' : `Show ${total.toLocaleString('en')} ${total === 1 ? 'finding' : 'findings'}`}</Button>
          </SheetClose>
        </div>
      </SheetContent>
    </Sheet>
  );
}
