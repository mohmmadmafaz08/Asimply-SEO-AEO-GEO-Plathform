import { Link } from 'react-router-dom';
import type { ComparisonItem } from '@/src/lib/api/auditLinkSchemas';
import { evidenceLevelSchema } from '@/src/lib/api/auditSchemas';
import { sideState } from '../comparisonModel';
import { ATTRIBUTION_LABELS } from '../model';
import { ruleName } from '../ruleCatalog';
import { ClassLabel } from './ComparisonSummary';
import { EvidenceLevelBadge } from './EvidenceLevelBadge';
import { SeverityPill } from './primitives';

const LINK = 'rounded-[4px] font-medium text-[var(--accent)] hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]';

/** One run's side: present or the class's wording, rule version, evidence level and a non-website attribution. */
function Side({ item, side }: { item: ComparisonItem; side: 'base' | 'current' }) {
  const present = Boolean(side === 'base' ? item.base_finding_id : item.finding_id);
  const version = side === 'base' ? item.base_rule_version : item.rule_version;
  const level = evidenceLevelSchema.safeParse(side === 'base' ? item.base_evidence_level : item.evidence_level);
  const attribution = side === 'base' ? item.base_attribution : item.attribution;
  return (
    <span className="flex flex-col items-start gap-1 text-[12px]">
      <span className={present ? 'font-medium text-[var(--text-primary)]' : 'text-[var(--text-secondary)]'}>{sideState(item.class, side, present)}</span>
      {present && (
        <span className="flex flex-wrap items-center gap-1 text-[var(--text-secondary)]">
          {version !== null && <span>Rule v{version}</span>}
          {level.success && <EvidenceLevelBadge level={level.data} />}
          {attribution && attribution !== 'website' && <span>{ATTRIBUTION_LABELS[attribution]}</span>}
        </span>
      )}
    </span>
  );
}

function Finding({ item }: { item: ComparisonItem }) {
  return (
    <span className="block min-w-0">
      <span className="block text-[13px] font-medium text-[var(--text-primary)]">{item.title}</span>
      <span className="block truncate font-mono text-[11px] text-[var(--text-secondary)]" title={item.rule_id}>{ruleName(item.rule_id) ?? item.rule_id}</span>
      <span className="block break-all font-mono text-[11px] text-[var(--text-secondary)]">{item.page_url ?? 'Site-wide'}</span>
    </span>
  );
}

/** One server page of compared findings: a table from 1280 px, cards below. "Details" opens the comparison panel. */
export function ComparisonTable({ items, itemHref }: { items: ComparisonItem[]; itemHref: (fingerprint: string) => string }) {
  return (
    <>
      <div className="hidden overflow-x-auto rounded-[8px] border border-[var(--border)] xl:block">
        <table className="w-full min-w-[980px] table-fixed text-left text-[13px]">
          <caption className="sr-only">Compared findings, baseline to current</caption>
          <thead className="bg-[var(--surface-subtle)] text-[12px] text-[var(--text-secondary)]">
            <tr>
              <th scope="col" className="w-[170px] px-3 py-2 font-medium">Class</th>
              <th scope="col" className="px-3 py-2 font-medium">Finding</th>
              <th scope="col" className="w-[100px] px-3 py-2 font-medium">Severity</th>
              <th scope="col" className="w-[170px] px-3 py-2 font-medium">Baseline</th>
              <th scope="col" className="w-[170px] px-3 py-2 font-medium">Current</th>
              <th scope="col" className="w-[80px] px-3 py-2"><span className="sr-only">Details</span></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border)]">
            {items.map((item) => (
              <tr key={item.fingerprint} className="align-top hover:bg-[var(--surface-subtle)]">
                <td className="px-3 py-2.5"><ClassLabel cls={item.class} className="text-[12px]" /></td>
                <td className="px-3 py-2.5"><Finding item={item} /></td>
                <td className="px-3 py-2.5"><SeverityPill severity={item.severity} /></td>
                <td className="px-3 py-2.5"><Side item={item} side="base" /></td>
                <td className="px-3 py-2.5"><Side item={item} side="current" /></td>
                <td className="px-3 py-2.5 text-right">
                  <Link to={itemHref(item.fingerprint)} className={`text-[12px] ${LINK}`}>Details<span className="sr-only"> of {item.title}</span></Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="space-y-2 xl:hidden" aria-label="Compared findings, baseline to current">
        {items.map((item) => (
          <li key={item.fingerprint} className="space-y-2.5 rounded-[8px] border border-[var(--border)] p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <ClassLabel cls={item.class} className="text-[12px]" />
              <SeverityPill severity={item.severity} />
            </div>
            <Finding item={item} />
            <dl className="grid grid-cols-2 gap-3">
              <div><dt className="text-[11px] text-[var(--text-secondary)]">Baseline</dt><dd><Side item={item} side="base" /></dd></div>
              <div><dt className="text-[11px] text-[var(--text-secondary)]">Current</dt><dd><Side item={item} side="current" /></dd></div>
            </dl>
            <Link to={itemHref(item.fingerprint)} className={`inline-block text-[12px] ${LINK}`}>Details<span className="sr-only"> of {item.title}</span></Link>
          </li>
        ))}
      </ul>
    </>
  );
}
