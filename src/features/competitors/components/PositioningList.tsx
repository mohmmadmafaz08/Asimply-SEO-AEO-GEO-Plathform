import type { ReactNode } from 'react';
import type { Positioning, Quote, ReportSite } from '@/src/lib/api/competitorSchemas';
import { PAGE_KIND_LABELS, TRUST_LABELS } from '../format';
import { Quotes } from './Quotes';

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-x-4 gap-y-0.5 py-2 sm:grid-cols-[140px_minmax(0,1fr)]">
      <dt className="text-xs leading-5 text-muted">{label}</dt>
      <dd className="min-w-0 break-words text-sm text-primary">{children}</dd>
    </div>
  );
}

const unseen = <span className="text-secondary">Not seen on the inspected pages</span>;
const names = (items: Quote[]) => (items.length === 0 ? unseen : items.map((item) => item.text).join(' · '));

function SitePositioning({ site, item }: { site: ReportSite; item: Positioning | undefined }) {
  const title = site.own ? 'Your website' : site.name;
  return (
    <section aria-label={title} className="min-w-0 space-y-3 rounded-lg border border-line p-4">
      <header><h3 className="text-sm font-semibold text-primary">{title}</h3><p className="break-all text-xs text-muted">{site.domain}</p></header>
      {!item ? <p className="text-sm text-secondary">No page of this website could be read.</p> : (
        <>
          <div className="space-y-1.5">
            <h4 className="text-xs font-medium text-secondary">In their own words (homepage)</h4>
            {item.statements.length === 0 ? <p className="text-sm">{unseen}</p> : <Quotes items={item.statements.slice(0, 4)} label={`Homepage statements of ${title}`} showDomain={false} />}
          </div>
          <dl className="divide-y divide-line border-y border-line">
            <Fact label="Homepage messages">{names(item.value_propositions)}</Fact>
            <Fact label="Service pages">{names(item.services)}</Fact>
            <Fact label="Says it is for">{names(item.audiences)}</Fact>
            <Fact label="Industry pages">{names(item.industries)}</Fact>
            <Fact label="Locations named">{item.locations.length === 0 ? unseen : item.locations.map((place) => place.name).join(' · ')}</Fact>
            <Fact label="Trust claims">{item.trust.length === 0 ? unseen : <>{item.trust.map((claim) => TRUST_LABELS[claim.kind] ?? claim.kind).join(' · ')}
              <span className="block text-xs text-muted">Claims in headings, not checked by Asimply.</span></>}</Fact>
            <Fact label="Structured data">{item.structured_data.length === 0 ? unseen : item.structured_data.slice(0, 8).map((type) => type.type).join(', ')}</Fact>
            <Fact label="Pages read">{item.page_kinds.map((kind) => `${PAGE_KIND_LABELS[kind.kind] ?? kind.kind} ${kind.pages}`).join(' · ')}</Fact>
          </dl>
          {item.inferred.length > 0 && (
            <div className="space-y-1.5">
              <h4 className="text-xs font-medium text-secondary">Inferred by fixed rules</h4>
              {item.inferred.map((row) => <p key={row.label} className="text-sm text-primary">{row.label}: {row.value}<span className="block text-xs text-muted">{row.rule}</span></p>)}
            </div>
          )}
        </>
      )}
    </section>
  );
}

/** How each website presents itself: quoted statements first, rule-based readings apart and named as such. */
export function PositioningList({ sites, items }: { sites: ReportSite[]; items: Positioning[] }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4 xl:grid-cols-2">
      {sites.map((site) => <SitePositioning key={site.id} site={site} item={items.find((item) => item.id === site.id)} />)}
    </div>
  );
}
