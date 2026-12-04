import type { AuditPageDetail } from '@/src/lib/api/auditSchemas';
import { SIGNAL_FAMILIES } from '../pageModel';
import { ObservationBadge, ObservedValue } from './ObservedValue';
import { pageState } from './PageSections';
import { DetailSection, PageUrl } from './primitives';

type Page = AuditPageDetail;
const note = (text: string) => <p className="text-[12px] text-[var(--text-secondary)]">{text}</p>;
const plural = (count: number, one: string, many: string) => `${count.toLocaleString('en')} ${count === 1 ? one : many}`;

/** Language alternates as stored: masked addresses (shown as text), the first 50, with what was not stored counted. */
export function LanguageSection({ page }: { page: Page }) {
  const head = pageState(page, 'rendered_head');
  const alternates = page.hreflang ?? [];
  const total = page.hreflang_total ?? alternates.length;
  const capped = page.truncated_fields.includes('hreflang');
  if (page.signal_status === null || head === 'unavailable' || head === 'not_checked') {
    return <DetailSection title="Language versions (hreflang)"><ObservedValue state={page.signal_status === null ? 'not_checked' : head}>{null}</ObservedValue></DetailSection>;
  }
  return (
    <DetailSection title={`Language versions (hreflang)${total > 0 ? ` (${total})` : ''}`}>
      {alternates.length === 0 ? note('No language alternates were declared in the page head.') : (
        <ul className="divide-y divide-[var(--border)] rounded-[8px] border border-[var(--border)]" aria-label="Declared language alternates">
          {alternates.map((alternate, index) => (
            <li key={index} className="flex items-start gap-3 px-3 py-1.5 text-[13px]">
              <span className="w-20 shrink-0 font-mono text-[12px]">{alternate.hreflang}</span>
              {alternate.href ? <PageUrl url={alternate.href} /> : <span className="text-[var(--text-secondary)]">No address</span>}
            </li>
          ))}
        </ul>
      )}
      {total > alternates.length && note(`Showing the first ${alternates.length} of ${total} stored alternates.`)}
      {capped && note('The page declared more alternates than are stored (at most 200), so this list is incomplete.')}
      {(page.hreflang_invalid ?? 0) > 0 && note(`${plural(page.hreflang_invalid ?? 0, 'declaration', 'declarations')} had an invalid language code or address and ${page.hreflang_invalid === 1 ? 'was' : 'were'} not stored.`)}
      {note('Addresses are masked (query values and token-like parts as ***) and shown as text.')}
    </DetailSection>
  );
}

/** Recognised schema.org type names only; other names are counted, never shown (they can contain arbitrary page text). */
export function StructuredDataSection({ page }: { page: Page }) {
  const state = pageState(page, 'structured_data');
  const types = page.structured_data_types;
  const unrecognized = page.structured_data_types_unrecognized ?? 0;
  if (types === null || page.signal_status === null) {
    return <DetailSection title="Structured data types"><ObservedValue state={page.signal_status === null || state === 'measured' ? 'not_checked' : state}>{null}</ObservedValue></DetailSection>;
  }
  return (
    <DetailSection title="Structured data types">
      <ObservedValue state={state}>
        {types.length === 0 ? <span className="text-[13px] text-[var(--text-secondary)]">No recognised schema.org types found.</span> : (
          <ul className="flex flex-wrap gap-1.5" aria-label="Recognised schema.org types">
            {types.map((type) => <li key={type} className="rounded-[4px] border border-[var(--border)] px-1.5 py-0.5 font-mono text-[12px]">{type}</li>)}
          </ul>
        )}
      </ObservedValue>
      {unrecognized > 0 && note(`${plural(unrecognized, 'further type is', 'further types are')} not on the recognised schema.org list and ${unrecognized === 1 ? 'is' : 'are'} not shown.`)}
      {page.truncated_fields.includes('structured_data_types') && note('More types were found than are stored (at most 50).')}
    </DetailSection>
  );
}

/** What this analysis read from the page, family by family. */
export function SignalSection({ page }: { page: Page }) {
  return (
    <DetailSection title="Signal collection">
      {page.signal_status === null ? note('This homepage-only analysis did not record collection states; its values were read in full.') : (
        <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 text-[13px]">
          {SIGNAL_FAMILIES.filter((family) => family.id in (page.signal_status ?? {}) || page.fetch_status === 'failed').map((family) => (
            <div key={family.id} className="contents">
              <dt className="text-[var(--text-secondary)]">{family.label}</dt>
              <dd className="text-right"><ObservationBadge state={pageState(page, family.id)} /></dd>
            </div>
          ))}
        </dl>
      )}
    </DetailSection>
  );
}
