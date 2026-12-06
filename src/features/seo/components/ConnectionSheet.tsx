import { useState } from 'react';
import { Button } from '@/src/components/ui/button';
import { Sheet, SheetBody, SheetContent, SheetHeader, SheetTitle } from '@/src/components/ui/sheet';
import { Skeleton } from '@/src/components/ui/skeleton';
import { ConfirmDialog } from '@/src/components/shared/ConfirmDialog';
import type { SeoStatus } from '@/src/lib/api/seoSchemas';
import { cn } from '@/src/lib/utils';
import { errorMessage } from '@/src/features/audit/useAudit';
import { useDisconnectGsc, useGscProperties, useSelectProperty } from '../useSeo';
import { PropertyHelp } from './PropertyHelp';

type Props = {
  projectId: string;
  status: SeoStatus;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Owners and admins may also delete collected data on disconnect (the server checks the same). */
  canDeleteData: boolean;
};

const MATCH_TEXT = { exact: 'Matches this website', partial: 'Covers part of this website', none: 'Another website' } as const;

export function ConnectionSheet({ projectId, status, open, onOpenChange, canDeleteData }: Props) {
  const connection = status.connection;
  const usable = connection?.status === 'authorized' || connection?.status === 'active';
  const properties = useGscProperties(projectId, open && usable);
  const select = useSelectProperty(projectId);
  const disconnect = useDisconnectGsc(projectId);
  const [choice, setChoice] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<null | 'keep' | 'delete'>(null);
  const selected = choice ?? properties.data?.selected ?? null;
  const changing = Boolean(connection?.property_url && selected && selected !== connection.property_url);

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent aria-describedby={undefined}>
        <SheetHeader><SheetTitle>Search Console connection</SheetTitle></SheetHeader>
        <SheetBody className="space-y-6">
          <section className="space-y-3" aria-labelledby="gsc-property-heading">
            <h3 id="gsc-property-heading" className="text-[13px] font-semibold text-[var(--text-primary)]">Property</h3>
            <p className="text-[13px] text-[var(--text-secondary)]">
              Only properties your Google account can access and that cover this website can be selected. Access is read-only.
            </p>
            {!usable && <p className="text-[13px] text-[var(--text-secondary)]">Reconnect Search Console to list properties.</p>}
            {usable && properties.isPending && <div className="space-y-2"><Skeleton className="h-14 w-full" /><Skeleton className="h-14 w-full" /></div>}
            {usable && properties.isError && <p role="alert" className="text-[13px] text-[var(--critical)]">{errorMessage(properties.error, 'Could not load properties.')}</p>}
            {properties.data && !properties.data.properties.some((property) => property.selectable) && (
              <PropertyHelp expected={properties.data.expected} hasOthers={properties.data.properties.length > 0}
                checking={properties.isFetching} onCheckAgain={() => void properties.refetch()} />
            )}
            {properties.data && properties.data.properties.length > 0 && (
              <fieldset className="space-y-2">
                <legend className="sr-only">Search Console properties</legend>
                {properties.data.properties.map((property) => (
                  <label key={property.siteUrl}
                    className={cn('flex cursor-pointer items-start gap-3 rounded-[8px] border p-3 text-[13px]',
                      selected === property.siteUrl ? 'border-[var(--accent)] bg-[var(--accent-soft)]' : 'border-[var(--border)]',
                      !property.selectable && 'cursor-not-allowed opacity-60')}>
                    <input type="radio" name="gsc-property" className="mt-0.5" value={property.siteUrl} disabled={!property.selectable}
                      checked={selected === property.siteUrl} onChange={() => setChoice(property.siteUrl)} />
                    <span className="min-w-0">
                      <span className="block break-all font-mono text-[12px] text-[var(--text-primary)]">{property.siteUrl}</span>
                      <span className="block text-[12px] text-[var(--text-secondary)]">
                        {property.type === 'domain' ? 'Domain property' : 'URL-prefix property'} · {MATCH_TEXT[property.match]} · {property.note}
                      </span>
                    </span>
                  </label>
                ))}
              </fieldset>
            )}
            {changing && (
              <p className="text-[12px] text-[var(--high)]">Changing the property deletes the data collected from the current one, so two properties are never mixed.</p>
            )}
            {select.isError && <p role="alert" className="text-[13px] text-[var(--critical)]">{errorMessage(select.error, 'Could not select the property.')}</p>}
            {usable && (
              <Button size="sm" disabled={!selected || select.isPending || selected === connection?.property_url && connection.status === 'active'}
                onClick={() => selected && select.mutate(selected, { onSuccess: () => onOpenChange(false) })}>
                {select.isPending ? 'Saving…' : 'Use this property'}
              </Button>
            )}
          </section>

          <section className="space-y-3 border-t border-[var(--border)] pt-5" aria-labelledby="gsc-disconnect-heading">
            <h3 id="gsc-disconnect-heading" className="text-[13px] font-semibold text-[var(--text-primary)]">Disconnect</h3>
            <p className="text-[13px] text-[var(--text-secondary)]">
              Disconnecting deletes the stored Google authorization and asks Google to revoke it. Collected data is kept unless you choose to delete it.
            </p>
            {disconnect.isError && <p role="alert" className="text-[13px] text-[var(--critical)]">{errorMessage(disconnect.error, 'Could not disconnect.')}</p>}
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" onClick={() => setConfirm('keep')} disabled={disconnect.isPending}>Disconnect, keep data</Button>
              {canDeleteData && <Button size="sm" variant="destructive" onClick={() => setConfirm('delete')} disabled={disconnect.isPending}>Disconnect and delete data</Button>}
            </div>
          </section>
        </SheetBody>
      </SheetContent>
      <ConfirmDialog open={confirm !== null} onOpenChange={(value) => !value && setConfirm(null)} destructive={confirm === 'delete'}
        title={confirm === 'delete' ? 'Disconnect and delete Search Console data?' : 'Disconnect Search Console?'}
        description={confirm === 'delete'
          ? 'The authorization and every collected Search Console row, intent and Search Console-based recommendation of this project are deleted. This cannot be undone.'
          : 'The authorization is deleted. Collected data stays visible and is not updated until you connect again.'}
        confirmLabel="Disconnect" loading={disconnect.isPending}
        onConfirm={() => disconnect.mutate(confirm === 'delete', { onSettled: () => setConfirm(null), onSuccess: () => onOpenChange(false) })} />
    </Sheet>
  );
}
