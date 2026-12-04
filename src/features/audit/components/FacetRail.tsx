import { type ReactNode, useId, useState } from 'react';
import type { AuditFacets, EvidenceLevel, FindingCategory, FindingSeverity } from '@/src/lib/api/auditSchemas';
import { cn } from '@/src/lib/utils';
import type { FiltersChange } from '../auditParams';
import { EVIDENCE_LABELS, EVIDENCE_LEVELS } from '../evidenceLevels';
import { ruleOptions } from '../issueFacets';
import { CATEGORIES, CATEGORY_LABELS, type FindingFilters, type FindingOrigin, HOMEPAGE_CATEGORIES, SEVERITIES, SEVERITY_LABELS } from '../model';
import { severitySwatchClass } from './primitives';
import { InlineError } from './states';

const RULES_SHOWN = 8;

type Facets = { data: AuditFacets | undefined; isError: boolean; error: unknown; retry: () => void };
type Props = { filters: FindingFilters; facets: Facets; scope: 'homepage' | 'site'; onChange: (change: FiltersChange) => void };

function toggle<T>(list: T[], value: T): T[] {
  return list.includes(value) ? list.filter((item) => item !== value) : [...list, value];
}

function Group({ legend, children }: { legend: string; children: ReactNode }) {
  return (
    <fieldset className="space-y-0.5">
      <legend className="mb-1.5 text-[12px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]">{legend}</legend>
      {children}
    </fieldset>
  );
}

/** One option: a native checkbox or radio (keyboard and screen readers work as usual) with its exact count. */
function Option({ type = 'checkbox', name, checked, count, onChange, children }: {
  type?: 'checkbox' | 'radio'; name?: string; checked: boolean; count: number | undefined; onChange: () => void; children: ReactNode;
}) {
  return (
    <label className={cn('flex cursor-pointer items-center gap-2 rounded-[6px] px-1.5 py-1 text-[13px] hover:bg-[var(--surface-subtle)]',
      'has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-[var(--accent)]')}>
      <input type={type} name={name} checked={checked} onChange={onChange} className="h-3.5 w-3.5 shrink-0 accent-[var(--accent)]" />
      <span className={cn('min-w-0 flex-1', count === 0 && !checked ? 'text-[var(--text-secondary)]' : 'text-[var(--text-primary)]')}>{children}</span>
      <span className="tabular-nums text-[12px] text-[var(--text-secondary)]">{count ?? '–'}</span>
    </label>
  );
}

function RuleGroup({ filters, byRule, onChange }: { filters: FindingFilters; byRule: Record<string, number> | undefined; onChange: Props['onChange'] }) {
  const [all, setAll] = useState(false);
  if (!byRule) return null;
  const options = ruleOptions(byRule, filters.rules);
  const shown = all ? options : options.slice(0, RULES_SHOWN);
  return (
    <Group legend="Rule">
      {options.length === 0 && <p className="px-1.5 text-[12px] text-[var(--text-secondary)]">No rules match the other filters.</p>}
      {shown.map((rule) => (
        <Option key={rule.id} checked={filters.rules.includes(rule.id)} count={rule.count}
          onChange={() => onChange((latest) => ({ ...latest, rules: toggle(latest.rules, rule.id) }))}>
          <span className="block leading-5" title={rule.id}>{rule.name}</span>
        </Option>
      ))}
      {options.length > RULES_SHOWN && (
        <button type="button" onClick={() => setAll(!all)} aria-expanded={all}
          className="px-1.5 py-1 text-[12px] font-medium text-[var(--accent)] hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--accent)]">
          {all ? 'Show fewer rules' : `Show all ${options.length} rules`}
        </button>
      )}
    </Group>
  );
}

const ORIGINS: { id: FindingOrigin; label: string }[] = [
  { id: null, label: 'Any' }, { id: 'page_rule', label: 'On one page' }, { id: 'site_rule', label: 'Site-wide' },
];

/**
 * Filters with exact server counts (audit_finding_facets). Each dimension is counted under the other filters, so a
 * count is what that option would list; selecting several options in one group widens the list.
 */
export function FacetRail({ filters, facets, scope, onChange }: Props) {
  const data = facets.data;
  // Radio names must be unique per rail: the desktop rail and the filter sheet can both be in the document.
  const originName = useId();
  const count = (map: Record<string, number> | undefined, key: string) => (data ? map?.[key] ?? 0 : undefined);
  const origin = (id: FindingOrigin) => {
    if (!data) return undefined;
    return id === null ? (data.by_origin.page_rule ?? 0) + (data.by_origin.site_rule ?? 0) : data.by_origin[id] ?? 0;
  };
  return (
    <div className="space-y-5">
      {facets.isError && <InlineError message={facets.error instanceof Error ? facets.error.message : 'Could not load the filter counts.'} onRetry={facets.retry} />}
      <Group legend="Severity">
        {SEVERITIES.map((severity) => (
          <Option key={severity} checked={filters.severities.includes(severity)} count={count(data?.by_severity, severity)}
            onChange={() => onChange((latest) => ({ ...latest, severities: toggle<FindingSeverity>(latest.severities, severity) }))}>
            <span className="inline-flex items-center gap-1.5"><span aria-hidden="true" className={cn('h-2 w-2 rounded-full', severitySwatchClass(severity))} />{SEVERITY_LABELS[severity]}</span>
          </Option>
        ))}
      </Group>
      <Group legend="Evidence level">
        {EVIDENCE_LEVELS.filter((level) => level !== 'unrated' || (data?.by_evidence_level.unrated ?? 0) > 0 || filters.evidence.includes(level)).map((level) => (
          <Option key={level} checked={filters.evidence.includes(level)} count={count(data?.by_evidence_level, level)}
            onChange={() => onChange((latest) => ({ ...latest, evidence: toggle<EvidenceLevel>(latest.evidence, level) }))}>
            <span title={EVIDENCE_LABELS[level].meaning}>{EVIDENCE_LABELS[level].label}</span>
          </Option>
        ))}
        <details className="px-1.5 pt-1 text-[12px] text-[var(--text-secondary)]">
          <summary className="cursor-pointer rounded-[4px] font-medium text-[var(--accent)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--accent)]">What the levels mean</summary>
          <dl className="mt-1.5 space-y-1.5">
            {EVIDENCE_LEVELS.map((level) => (
              <div key={level}><dt className="font-medium text-[var(--text-primary)]">{EVIDENCE_LABELS[level].label}</dt><dd>{EVIDENCE_LABELS[level].meaning}</dd></div>
            ))}
          </dl>
        </details>
      </Group>
      <Group legend="Category">
        {(scope === 'homepage' ? HOMEPAGE_CATEGORIES : CATEGORIES).map((category) => (
          <Option key={category} checked={filters.categories.includes(category)} count={count(data?.by_category, category)}
            onChange={() => onChange((latest) => ({ ...latest, categories: toggle<FindingCategory>(latest.categories, category) }))}>
            {CATEGORY_LABELS[category]}
          </Option>
        ))}
      </Group>
      {scope === 'site' && (
        <Group legend="Where">
          {ORIGINS.map((item) => (
            <Option key={item.id ?? 'any'} type="radio" name={originName} checked={filters.origin === item.id} count={origin(item.id)}
              onChange={() => onChange((latest) => ({ ...latest, origin: item.id }))}>
              {item.label}
            </Option>
          ))}
        </Group>
      )}
      <RuleGroup filters={filters} byRule={data?.by_rule} onChange={onChange} />
    </div>
  );
}
