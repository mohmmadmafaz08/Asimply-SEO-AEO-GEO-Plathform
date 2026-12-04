import { Link } from 'react-router-dom';
import type { AuditPageItem } from '@/src/lib/api/auditSchemas';
import { INDEXABILITY_LABELS } from '../pageModel';

const LINK = 'rounded-[4px] hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]';
const NUM = 'px-3 py-2.5 text-right tabular-nums';

export function httpLabel(page: AuditPageItem): string {
  if (page.fetch_status === 'failed') return 'Not fetched';
  return page.http_status === null ? 'Not reported' : String(page.http_status);
}

/** The page's own website findings, and site-wide findings that list it, apart. */
function FindingCount({ page }: { page: AuditPageItem }) {
  return (
    <span className="tabular-nums">
      {page.findings}
      {page.site_findings > 0 && <span className="ml-1 text-[11px] text-[var(--text-secondary)]">+{page.site_findings} site-wide</span>}
    </span>
  );
}

/**
 * One server page of analysed pages: a table from 1024 px, cards below. The masked URL is the row's only link (it opens
 * the page panel, never the address itself).
 */
export function PageTable({ items, pageHref }: { items: AuditPageItem[]; pageHref: (id: string) => string }) {
  return (
    <>
      <div className="hidden overflow-x-auto rounded-[8px] border border-[var(--border)] lg:block">
        <table className="w-full min-w-[880px] table-fixed text-left text-[13px]">
          <caption className="sr-only">Analysed pages</caption>
          <thead className="bg-[var(--surface-subtle)] text-[12px] text-[var(--text-secondary)]">
            <tr>
              <th scope="col" className="px-3 py-2 font-medium">Page</th>
              <th scope="col" className="w-[96px] px-3 py-2 font-medium">HTTP</th>
              <th scope="col" className="w-[120px] px-3 py-2 font-medium">Indexability</th>
              <th scope="col" className="w-[64px] px-3 py-2 text-right font-medium">Depth</th>
              <th scope="col" className="w-[72px] px-3 py-2 text-right font-medium">Words</th>
              <th scope="col" className="w-[104px] px-3 py-2 text-right font-medium"><abbr title="Internal / external links on the page" className="no-underline">Links int / ext</abbr></th>
              <th scope="col" className="w-[132px] px-3 py-2 text-right font-medium">Findings</th>
              <th scope="col" className="w-[76px] px-3 py-2 font-medium">Sitemap</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border)]">
            {items.map((page) => (
              <tr key={page.id} className="hover:bg-[var(--surface-subtle)]">
                <td className="px-3 py-2.5">
                  <Link to={pageHref(page.id)} className={`block truncate font-mono text-[12px] text-[var(--text-primary)] ${LINK}`} title={page.url}>{page.url}</Link>
                  <div className="truncate text-[12px] text-[var(--text-secondary)]">{page.title ?? 'No title found'}</div>
                </td>
                <td className="px-3 py-2.5 tabular-nums">{httpLabel(page)}</td>
                <td className="px-3 py-2.5 text-[var(--text-secondary)]">{INDEXABILITY_LABELS[page.indexability]}</td>
                <td className={NUM}>{page.depth ?? '—'}</td>
                <td className={NUM}>{page.word_count}</td>
                <td className={NUM}>{page.internal_link_count} / {page.external_link_count}</td>
                <td className={NUM}><FindingCount page={page} /></td>
                <td className="px-3 py-2.5 text-[var(--text-secondary)]">{page.in_sitemap ? 'Yes' : 'No'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="space-y-2 lg:hidden" aria-label="Analysed pages">
        {items.map((page) => (
          <li key={page.id}>
            <Link to={pageHref(page.id)}
              className="block space-y-2 rounded-[8px] border border-[var(--border)] p-3 hover:bg-[var(--surface-subtle)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--accent)]">
              <span className="block min-w-0">
                <span className="block break-all font-mono text-[12px] text-[var(--text-primary)]">{page.url}</span>
                <span className="block text-[12px] text-[var(--text-secondary)]">{page.title ?? 'No title found'}</span>
              </span>
              <dl className="grid grid-cols-3 gap-2 text-[12px]">
                <div><dt className="text-[var(--text-secondary)]">HTTP</dt><dd className="tabular-nums text-[var(--text-primary)]">{httpLabel(page)}</dd></div>
                <div><dt className="text-[var(--text-secondary)]">Indexability</dt><dd className="text-[var(--text-primary)]">{INDEXABILITY_LABELS[page.indexability]}</dd></div>
                <div><dt className="text-[var(--text-secondary)]">Findings</dt><dd className="text-[var(--text-primary)]"><FindingCount page={page} /></dd></div>
                <div><dt className="text-[var(--text-secondary)]">Words</dt><dd className="tabular-nums text-[var(--text-primary)]">{page.word_count}</dd></div>
                <div><dt className="text-[var(--text-secondary)]">Links int / ext</dt><dd className="tabular-nums text-[var(--text-primary)]">{page.internal_link_count} / {page.external_link_count}</dd></div>
                <div><dt className="text-[var(--text-secondary)]">Depth · sitemap</dt><dd className="text-[var(--text-primary)]">{page.depth ?? '—'} · {page.in_sitemap ? 'Yes' : 'No'}</dd></div>
              </dl>
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}
