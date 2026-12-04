import { Link } from 'react-router-dom';
import type { LinkTarget } from '@/src/lib/api/auditLinkSchemas';
import { LinkOutcomeBadge } from './LinkOutcomeBadge';

const NUM = 'px-3 py-2.5 text-right tabular-nums';
const LINK = 'block truncate rounded-[4px] font-mono text-[12px] text-[var(--text-primary)] hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]';

/**
 * One server page of checked link targets: a table from 1024 px, cards below. Every address is the stored masked
 * value; the target is the row's only link and opens the target panel, never the address.
 */
export function LinkTable({ items, targetHref }: { items: LinkTarget[]; targetHref: (id: number) => string }) {
  return (
    <>
      <div className="hidden overflow-x-auto rounded-[8px] border border-[var(--border)] lg:block">
        <table className="w-full min-w-[860px] table-fixed text-left text-[13px]">
          <caption className="sr-only">Checked internal link targets</caption>
          <thead className="bg-[var(--surface-subtle)] text-[12px] text-[var(--text-secondary)]">
            <tr>
              <th scope="col" className="px-3 py-2 font-medium">Target</th>
              <th scope="col" className="w-[190px] px-3 py-2 font-medium">Outcome</th>
              <th scope="col" className="w-[64px] px-3 py-2 text-right font-medium">HTTP</th>
              <th scope="col" className="w-[24%] px-3 py-2 font-medium">Final address</th>
              <th scope="col" className="w-[124px] whitespace-nowrap px-3 py-2 text-right font-medium"><abbr title="Request attempts / observations recorded" className="no-underline">Requests / obs.</abbr></th>
              <th scope="col" className="w-[96px] px-3 py-2 text-right font-medium">Linked from</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border)]">
            {items.map((target) => (
              <tr key={target.id} className="hover:bg-[var(--surface-subtle)]">
                <td className="px-3 py-2.5"><Link to={targetHref(target.id)} className={LINK} title={target.url}>{target.url}</Link></td>
                <td className="px-3 py-2.5"><LinkOutcomeBadge outcome={target.outcome} requests={target.requests} /></td>
                <td className={NUM}>{target.http_status ?? '—'}</td>
                <td className="truncate px-3 py-2.5 font-mono text-[12px] text-[var(--text-secondary)]" title={target.final_url ?? undefined}>{target.final_url ?? '—'}</td>
                <td className={NUM}>{target.requests} / {target.observations}</td>
                <td className={NUM}>{target.referring_pages}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="space-y-2 lg:hidden" aria-label="Checked internal link targets">
        {items.map((target) => (
          <li key={target.id}>
            <Link to={targetHref(target.id)}
              className="block space-y-1.5 rounded-[8px] border border-[var(--border)] p-3 hover:bg-[var(--surface-subtle)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--accent)]">
              <LinkOutcomeBadge outcome={target.outcome} requests={target.requests} />
              <span className="block break-all font-mono text-[12px] text-[var(--text-primary)]">{target.url}</span>
              <span className="block text-[12px] text-[var(--text-secondary)]">
                HTTP {target.http_status ?? '—'} · linked from {target.referring_pages} {target.referring_pages === 1 ? 'page' : 'pages'} · {target.requests} {target.requests === 1 ? 'request attempt' : 'request attempts'}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}
