import { Link } from 'react-router-dom';
import type { AuditFinding } from '@/src/lib/api/auditSchemas';
import { CATEGORY_LABELS } from '../model';
import { ruleName } from '../ruleCatalog';
import { EvidenceLevelBadge } from './EvidenceLevelBadge';
import { AttributionNote, SeverityPill } from './primitives';

const LINK = 'rounded-[4px] font-medium text-[var(--text-primary)] hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]';

/** A page finding names its (masked) page; a site finding says how many pages it covers. */
export const findingLocation = (finding: AuditFinding) =>
  finding.page?.url ?? `Site-wide · ${finding.affected_pages} ${finding.affected_pages === 1 ? 'page' : 'pages'}`;

/**
 * One server page of findings: a table from 768 px, cards below. The title is the row's only link (it opens the
 * detail panel); locations are text, so links are never nested and masked URLs are never opened.
 */
export function FindingTable({ items, findingHref }: { items: AuditFinding[]; findingHref: (id: string) => string }) {
  return (
    <>
      <div className="hidden overflow-x-auto rounded-[8px] border border-[var(--border)] md:block">
        <table className="w-full table-fixed text-left text-[13px]">
          <caption className="sr-only">Findings</caption>
          <thead className="bg-[var(--surface-subtle)] text-[12px] text-[var(--text-secondary)]">
            <tr>
              <th scope="col" className="px-3 py-2 font-medium">Issue</th>
              <th scope="col" className="w-[100px] px-3 py-2 font-medium">Severity</th>
              <th scope="col" className="hidden w-[150px] px-3 py-2 font-medium lg:table-cell">Category</th>
              <th scope="col" className="w-[132px] px-3 py-2 font-medium">Evidence</th>
              <th scope="col" className="w-[28%] px-3 py-2 font-medium">Location</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border)]">
            {items.map((finding) => (
              <tr key={finding.id} className="align-top hover:bg-[var(--surface-subtle)]">
                <td className="px-3 py-2.5">
                  <Link to={findingHref(finding.id)} className={LINK}>{finding.title}</Link>
                  <div className="mt-0.5 text-[12px] text-[var(--text-secondary)]">
                    {ruleName(finding.rule_id) ?? finding.rule_id}<span className="lg:hidden"> · {CATEGORY_LABELS[finding.category]}</span>
                  </div>
                  <AttributionNote attribution={finding.attribution} />
                </td>
                <td className="px-3 py-2.5"><SeverityPill severity={finding.severity} /></td>
                <td className="hidden px-3 py-2.5 text-[var(--text-secondary)] lg:table-cell">{CATEGORY_LABELS[finding.category]}</td>
                <td className="px-3 py-2.5"><EvidenceLevelBadge level={finding.evidence_level} describe={false} /></td>
                <td className="truncate px-3 py-2.5 font-mono text-[12px] text-[var(--text-secondary)]" title={findingLocation(finding)}>{findingLocation(finding)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="space-y-2 md:hidden" aria-label="Findings">
        {items.map((finding) => (
          <li key={finding.id}>
            <Link to={findingHref(finding.id)}
              className="block space-y-1.5 rounded-[8px] border border-[var(--border)] p-3 hover:bg-[var(--surface-subtle)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--accent)]">
              <span className="flex flex-wrap items-center gap-2">
                <SeverityPill severity={finding.severity} />
                <EvidenceLevelBadge level={finding.evidence_level} describe={false} />
              </span>
              <span className="block text-[13px] font-medium text-[var(--text-primary)]">{finding.title}</span>
              <span className="block text-[12px] text-[var(--text-secondary)]">
                {CATEGORY_LABELS[finding.category]} · {ruleName(finding.rule_id) ?? finding.rule_id} <AttributionNote attribution={finding.attribution} />
              </span>
              <span className="block break-all font-mono text-[11px] text-[var(--text-secondary)]">{findingLocation(finding)}</span>
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}
