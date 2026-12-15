import type { ReactNode } from 'react';
import type { ReportSite } from '@/src/lib/api/competitorSchemas';

export type MatrixRow = { key: string; title: string; note?: ReactNode; cell: (siteId: string) => ReactNode; evidence?: ReactNode };

const siteLabel = (site: ReportSite) => (site.own ? 'Your website' : site.name);

/** Rows compared across websites: a table from tablet width, one block per row on a phone. The own website comes first. */
export function SiteMatrix({ caption, rowLabel, sites, rows }: { caption: string; rowLabel: string; sites: ReportSite[]; rows: MatrixRow[] }) {
  return (
    <>
      <div className="hidden overflow-x-auto rounded-lg border border-line md:block">
        <table className="w-full text-left text-sm" style={{ minWidth: `${14 + sites.length * 8.5}rem` }}>
          <caption className="sr-only">{caption}</caption>
          <thead className="bg-subtle text-xs text-secondary">
            <tr>
              <th scope="col" className="w-56 px-4 py-2 font-medium">{rowLabel}</th>
              {sites.map((site) => (
                <th key={site.id} scope="col" className="px-3 py-2 align-bottom font-medium">
                  <span className="block text-primary">{siteLabel(site)}</span>
                  <span className="block break-all font-normal text-muted">{site.domain}</span>
                </th>
              ))}
            </tr>
          </thead>
          {rows.map((row) => (
            <tbody key={row.key} className="border-t border-line">
              <tr className="align-top">
                <th scope="row" className="px-4 py-2.5 font-medium text-primary">
                  {row.title}
                  {row.note && <span className="block text-xs font-normal text-muted">{row.note}</span>}
                </th>
                {sites.map((site) => <td key={site.id} className="px-3 py-2.5 text-secondary">{row.cell(site.id)}</td>)}
              </tr>
              {row.evidence && <tr><td colSpan={sites.length + 1} className="px-4 pb-3">{row.evidence}</td></tr>}
            </tbody>
          ))}
        </table>
      </div>
      <ul aria-label={caption} className="divide-y divide-line rounded-lg border border-line md:hidden">
        {rows.map((row) => (
          <li key={row.key} className="space-y-2 px-4 py-3">
            <div>
              <p className="text-sm font-medium text-primary">{row.title}</p>
              {row.note && <p className="text-xs text-muted">{row.note}</p>}
            </div>
            <dl className="space-y-1 text-sm">
              {sites.map((site) => (
                <div key={site.id} className="flex items-baseline justify-between gap-3">
                  <dt className="min-w-0 break-words text-xs text-secondary">{siteLabel(site)}</dt>
                  <dd className="shrink-0 text-secondary">{row.cell(site.id)}</dd>
                </div>
              ))}
            </dl>
            {row.evidence}
          </li>
        ))}
      </ul>
    </>
  );
}
