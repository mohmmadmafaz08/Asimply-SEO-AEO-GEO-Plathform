import { useState } from 'react';
import { Button } from '@/src/components/ui/button';
import { Sheet, SheetBody, SheetContent, SheetHeader, SheetTitle } from '@/src/components/ui/sheet';
import { Skeleton } from '@/src/components/ui/skeleton';
import { Notice } from '@/src/components/shared/Notice';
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
            <h3 id="gsc-property-heading" className="text-sm font-semibold text-primary">Property</h3>
            <p className="text-sm text-secondary">
              Only properties your Google account can access and that cover this website can be selected. Access is read-only.
            </p>
            {!usable && <p className="text-sm text-secondary">Reconnect Search Console to list properties.</p>}
            {usable && properties.isPending && <div className="space-y-2"><Skeleton className="h-14 w-full" /><Skeleton className="h-14 w-full" /></div>}
            {usable && properties.isError && <p role="alert" className="text-sm text-critical">{errorMessage(properties.error, 'Could not load properties.')}</p>}
            {properties.data && !properties.data.properties.some((property) => property.selectable) && (
              <PropertyHelp expected={properties.data.expected} hasOthers={properties.data.properties.length > 0}
                checking={properties.isFetching} onCheckAgain={() => void properties.refetch()} />
            )}
            {properties.data && properties.data.properties.length > 0 && (
              <fieldset className="space-y-2">
                <legend className="sr-only">Search Console properties</legend>
                {properties.data.properties.map((property) => (
                  <label key={property.siteUrl}
                    className={cn('flex items-start gap-3 rounded-md border px-3 py-2.5 text-sm transition-colors',
                      selected === property.siteUrl ? 'border-accent bg-accent-soft' : 'border-line hover:bg-subtle',
                      !property.selectable && 'cursor-not-allowed opacity-60 hover:bg-transparent')}>
                    <input type="radio" name="gsc-property" className="mt-0.5 accent-accent" value={property.siteUrl} disabled={!property.selectable}
                      checked={selected === property.siteUrl} onChange={() => setChoice(property.siteUrl)} />
                    <span className="min-w-0">
                      <span className="block break-all font-mono text-xs text-primary">{property.siteUrl}</span>
                      <span className="block text-xs text-secondary">
                        {property.type === 'domain' ? 'Domain property' : 'URL-prefix property'} · {MATCH_TEXT[property.match]} · {property.note}
                      </span>
                    </span>
                  </label>
                ))}
              </fieldset>
            )}
            {changing && (
              <Notice tone="warning" role="note">Changing the property deletes the data collected from the current one, so two properties are never mixed.</Notice>
            )}
            {select.isError && <p role="alert" className="text-sm text-critical">{errorMessage(select.error, 'Could not select the property.')}</p>}
            {usable && (
              <Button disabled={!selected || select.isPending || selected === connection?.property_url && connection.status === 'active'}
                onClick={() => selected && select.mutate(selected, { onSuccess: () => onOpenChange(false) })}>
                {select.isPending ? 'Saving…' : 'Use this property'}
              </Button>
            )}
          </section>

          <section className="space-y-3 border-t border-line pt-5" aria-labelledby="gsc-disconnect-heading">
            <h3 id="gsc-disconnect-heading" className="text-sm font-semibold text-primary">Disconnect</h3>
            <p className="text-sm text-secondary">
              Disconnecting deletes the stored Google authorization and asks Google to revoke it. Collected data is kept unless you choose to delete it.
            </p>
            {disconnect.isError && <p role="alert" className="text-sm text-critical">{errorMessage(disconnect.error, 'Could not disconnect.')}</p>}
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" onClick={() => setConfirm('keep')} disabled={disconnect.isPending}>Disconnect, keep data</Button>
              {canDeleteData && <Button variant="destructive" onClick={() => setConfirm('delete')} disabled={disconnect.isPending}>Disconnect and delete data</Button>}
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
