import { ExternalLink, RefreshCw } from 'lucide-react';
import { Button } from '@/src/components/ui/button';

type Props = {
  /** The URL-prefix property that would match this website exactly, from the server. */
  expected: string | null;
  /** True when the account has properties, but none covers this website. */
  hasOthers: boolean;
  checking: boolean;
  onCheckAgain: () => void;
};

/** Shown in the property picker when no listed property can be selected: how to add and verify the right one. */
export function PropertyHelp({ expected, hasOthers, checking, onCheckAgain }: Props) {
  return (
    <div className="space-y-3 rounded-[8px] border border-[var(--border)] bg-[var(--surface-subtle)] p-3 text-[13px]" role="note"
      aria-labelledby="gsc-property-help-heading">
      <p id="gsc-property-help-heading" className="font-medium text-[var(--text-primary)]">
        {hasOthers ? 'None of the properties this Google account can access covers this website.'
          : 'This Google account has no Search Console properties.'}
      </p>
      <ol className="list-decimal space-y-1.5 pl-5 text-[var(--text-secondary)]">
        <li>
          In Google Search Console, add a <span className="font-medium text-[var(--text-primary)]">URL prefix</span> property
          {expected ? <> for exactly <span className="break-all font-mono text-[12px] text-[var(--text-primary)]">{expected}</span></> : ' for this website'}.
          A Domain property also works if you can add DNS records for the domain.
        </li>
        <li>
          Verify it, for example with the HTML tag method: add Google&apos;s meta tag to the home page and publish the site. Keep the
          existing Asimply verification tag; both can stay.
        </li>
        <li>Use the Google account you connected here, or give that account access to the property in Search Console.</li>
      </ol>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="outline" onClick={onCheckAgain} disabled={checking}>
          <RefreshCw className={checking ? 'animate-spin' : undefined} aria-hidden="true" />
          {checking ? 'Checking…' : 'Check again'}
        </Button>
        <a href="https://search.google.com/search-console" target="_blank" rel="noopener noreferrer"
          className="inline-flex items-center gap-1 text-[13px] font-medium text-[var(--accent)] underline-offset-2 hover:underline focus-visible:outline-2">
          Open Search Console <ExternalLink className="size-3.5" aria-hidden="true" /><span className="sr-only">(opens in a new tab)</span>
        </a>
      </div>
    </div>
  );
}
