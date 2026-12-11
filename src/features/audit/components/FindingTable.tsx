import { Link } from 'react-router-dom';
import type { AuditFinding } from '@/src/lib/api/auditSchemas';
import { CATEGORY_LABELS } from '../model';
import { ruleName } from '../ruleCatalog';
import { EvidenceLevelBadge } from './EvidenceLevelBadge';
import { AttributionNote, SeverityPill } from './primitives';

const LINK = 'rounded-sm font-medium text-primary hover:underline';

/** A page finding names its (masked) page; a site finding says how many pages it covers. */
export const findingLocation = (finding: AuditFinding) =>
  finding.page?.url ?? `Site-wide · ${finding.affected_pages} ${finding.affected_pages === 1 ? 'page' : 'pages'}`;

/** Addresses are monospaced; "Site-wide · n pages" is a sentence. */
const Location = ({ finding }: { finding: AuditFinding }) => <span className={finding.page ? 'font-mono' : undefined}>{findingLocation(finding)}</span>;

/**
 * One server page of findings: a table from 768 px, a divided list below. The title is the row's only link (it opens the
 * detail panel); locations are text, so links are never nested and masked URLs are never opened.
 */
export function FindingTable({ items, findingHref }: { items: AuditFinding[]; findingHref: (id: string) => string }) {
  return (
    <>
      <div className="hidden overflow-x-auto rounded-lg border border-line md:block">
        <table className="w-full table-fixed text-left text-sm">
          <caption className="sr-only">Findings</caption>
          <thead className="bg-subtle text-xs text-secondary">
            <tr>
              <th scope="col" className="px-3 py-2 font-medium">Issue</th>
              <th scope="col" className="w-[100px] px-3 py-2 font-medium">Severity</th>
              <th scope="col" className="hidden w-[150px] px-3 py-2 font-medium lg:table-cell">Category</th>
              <th scope="col" className="w-[132px] px-3 py-2 font-medium">Evidence</th>
              <th scope="col" className="w-[28%] px-3 py-2 font-medium">Location</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {items.map((finding) => (
              <tr key={finding.id} className="align-top transition-colors hover:bg-hover">
                <td className="px-3 py-2.5">
                  <Link to={findingHref(finding.id)} className={LINK}>{finding.title}</Link>
                  <div className="mt-0.5 text-xs text-secondary">
                    {ruleName(finding.rule_id) ?? finding.rule_id}<span className="lg:hidden"> · {CATEGORY_LABELS[finding.category]}</span>
                  </div>
                  <AttributionNote attribution={finding.attribution} />
                </td>
                <td className="px-3 py-2.5"><SeverityPill severity={finding.severity} /></td>
                <td className="hidden px-3 py-2.5 text-secondary lg:table-cell">{CATEGORY_LABELS[finding.category]}</td>
                <td className="px-3 py-2.5"><EvidenceLevelBadge level={finding.evidence_level} describe={false} /></td>
                <td className="truncate px-3 py-2.5 text-xs text-secondary" title={findingLocation(finding)}><Location finding={finding} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="divide-y divide-line border-y border-line md:hidden" aria-label="Findings">
        {items.map((finding) => (
          <li key={finding.id}>
            <Link to={findingHref(finding.id)}
              className="block space-y-1.5 px-1 py-3 transition-colors hover:bg-hover -outline-offset-2">
              <span className="flex flex-wrap items-center gap-2">
                <SeverityPill severity={finding.severity} />
                <EvidenceLevelBadge level={finding.evidence_level} describe={false} />
              </span>
              <span className="block text-sm font-medium text-primary">{finding.title}</span>
              <span className="block text-xs text-secondary">
                {CATEGORY_LABELS[finding.category]} · {ruleName(finding.rule_id) ?? finding.rule_id} <AttributionNote attribution={finding.attribution} />
              </span>
              <span className="block break-all text-xs text-secondary"><Location finding={finding} /></span>
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}
