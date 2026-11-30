import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Search } from 'lucide-react';
import { Input } from '@/src/components/ui/input';
import { Button } from '@/src/components/ui/button';
import type { AuditFinding, BoundedList, FindingCategory, FindingSeverity } from '@/src/lib/api/auditApi';
import { cn, formatDateTime } from '@/src/lib/utils';
import {
  applyFindingFilters, CATEGORIES, CATEGORY_LABELS, EMPTY_FILTERS, type FindingFilters, hasActiveFilters, paginate,
  SEVERITIES, SEVERITY_LABELS,
} from '../model';
import type { FiltersChange } from '../auditParams';
import { SeverityPill } from './primitives';
import { NoFilterResults, TruncationNotice, ZeroFindings } from './states';

export const ISSUES_PAGE_SIZE = 25;

type Props = {
  findings: BoundedList<AuditFinding>;
  filters: FindingFilters;
  pageNumber: number;
  onFiltersChange: (change: FiltersChange) => void;
  onPageChange: (page: number) => void;
  findingHref: (findingId: string) => string;
};

function toggle<T>(list: T[], value: T): T[] {
  return list.includes(value) ? list.filter((item) => item !== value) : [...list, value];
}

function FilterChip({ label, pressed, onClick }: { label: string; pressed: boolean; onClick: () => void }) {
  return (
    <button type="button" aria-pressed={pressed} onClick={onClick}
      className={cn('rounded-[6px] border px-2 py-1 text-[12px] font-medium transition-colors cursor-pointer',
        pressed ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
          : 'border-[var(--border)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]')}>
      {label}
    </button>
  );
}

const resetFilters: FiltersChange = () => EMPTY_FILTERS;

/**
 * The search box keeps what was typed. The URL is updated in a React transition and can lag
 * behind fast typing, so a box bound directly to it would drop keystrokes. Changes made
 * elsewhere (Reset filters, back) are adopted whenever the box does not have focus.
 */
function SearchField({ query, onChange }: { query: string; onChange: (change: FiltersChange) => void }) {
  const [text, setText] = useState(query);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (document.activeElement !== input.current) setText(query);
  }, [query]);
  return (
    <div className="relative flex-1">
      <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" aria-hidden="true" />
      <Input ref={input} value={text}
        onChange={(event) => { const typed = event.target.value; setText(typed); onChange((latest) => ({ ...latest, query: typed })); }}
        placeholder="Search issue title or affected URL" aria-label="Search findings" className="h-8 pl-8 text-[13px]" />
    </div>
  );
}

// Each control describes its change as a function of the latest filters, so quick
// successive changes compose instead of overwriting each other.
function Filters({ filters, onChange }: { filters: FindingFilters; onChange: (change: FiltersChange) => void }) {
  return (
    <div className="space-y-3">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <SearchField query={filters.query} onChange={onChange} />
        <label className="flex items-center gap-2 text-[12px] text-[var(--text-secondary)]">
          Sort by
          <select value={filters.sort} onChange={(event) => { const sort = event.target.value === 'title' ? 'title' : 'severity'; onChange((latest) => ({ ...latest, sort })); }}
            className="h-8 rounded-[7px] border border-[var(--border)] bg-[var(--bg)] px-2 text-[13px] text-[var(--text-primary)]">
            <option value="severity">Severity</option>
            <option value="title">Issue title</option>
          </select>
        </label>
        <Button size="sm" variant="ghost" onClick={() => onChange(resetFilters)} disabled={!hasActiveFilters(filters) && filters.sort === EMPTY_FILTERS.sort}>
          Reset filters
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter by severity">
        <span className="mr-1 text-[12px] text-[var(--text-muted)]">Severity</span>
        {SEVERITIES.map((severity) => (
          <FilterChip key={severity} label={SEVERITY_LABELS[severity]} pressed={filters.severities.includes(severity)}
            onClick={() => onChange((latest) => ({ ...latest, severities: toggle<FindingSeverity>(latest.severities, severity) }))} />
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter by category">
        <span className="mr-1 text-[12px] text-[var(--text-muted)]">Category</span>
        {CATEGORIES.map((category) => (
          <FilterChip key={category} label={CATEGORY_LABELS[category]} pressed={filters.categories.includes(category)}
            onClick={() => onChange((latest) => ({ ...latest, categories: toggle<FindingCategory>(latest.categories, category) }))} />
        ))}
      </div>
    </div>
  );
}

export function IssuesTab({ findings, filters, pageNumber, onFiltersChange, onPageChange, findingHref }: Props) {
  if (findings.total === 0) return <ZeroFindings />;
  const filtered = applyFindingFilters(findings.items, filters);
  const slice = paginate(filtered, pageNumber, ISSUES_PAGE_SIZE);

  return (
    <div className="space-y-4">
      <Filters filters={filters} onChange={onFiltersChange} />
      {findings.truncated && <TruncationNotice shown={findings.items.length} total={findings.total} />}
      <p className="text-[12px] text-[var(--text-muted)]" aria-live="polite">
        {filtered.length} of {findings.items.length} findings
        {findings.truncated && ` (the first ${findings.items.length} of ${findings.total} are loaded)`}
      </p>
      {filtered.length === 0 ? (
        <NoFilterResults onReset={() => onFiltersChange(resetFilters)} />
      ) : (
        <>
          <div className="relative hidden overflow-x-auto rounded-[8px] border border-[var(--border)] xl:block">
            <table className="w-full text-left text-[13px]">
              <caption className="sr-only">Findings</caption>
              <thead className="bg-[var(--surface-subtle)] text-[12px] text-[var(--text-muted)]">
                <tr>
                  <th scope="col" className="px-3 py-2 font-medium">Issue</th>
                  <th scope="col" className="px-3 py-2 font-medium">Severity</th>
                  <th scope="col" className="px-3 py-2 font-medium">Category</th>
                  <th scope="col" className="px-3 py-2 font-medium">Affected page</th>
                  <th scope="col" className="px-3 py-2 font-medium">Rule</th>
                  <th scope="col" className="px-3 py-2 font-medium">Detected</th>
                  <th scope="col" className="px-3 py-2"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {slice.items.map((finding) => (
                  <tr key={finding.id}>
                    <td className="px-3 py-2.5 font-medium text-[var(--text-primary)]">{finding.title}</td>
                    <td className="px-3 py-2.5"><SeverityPill severity={finding.severity} /></td>
                    <td className="px-3 py-2.5 text-[var(--text-secondary)]">{CATEGORY_LABELS[finding.category]}</td>
                    <td className="max-w-[260px] truncate px-3 py-2.5 font-mono text-[12px] text-[var(--text-secondary)]" title={finding.pageUrl}>{finding.pageUrl}</td>
                    <td className="px-3 py-2.5 font-mono text-[11px] text-[var(--text-muted)]">{finding.ruleId}</td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-[12px] text-[var(--text-muted)]">{formatDateTime(finding.detectedAt)}</td>
                    <td className="px-3 py-2.5 text-right">
                      <Button asChild size="sm" variant="outline"><Link to={findingHref(finding.id)}>Details<span className="sr-only">: {finding.title}</span></Link></Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="space-y-2 xl:hidden" aria-label="Findings">
            {slice.items.map((finding) => (
              <li key={finding.id}>
                <Link to={findingHref(finding.id)} className="block space-y-1.5 rounded-[8px] border border-[var(--border)] p-3 hover:bg-[var(--surface-subtle)]">
                  <div className="flex flex-wrap items-center gap-2">
                    <SeverityPill severity={finding.severity} />
                    <span className="text-[13px] font-medium text-[var(--text-primary)]">{finding.title}</span>
                  </div>
                  <p className="text-[12px] text-[var(--text-secondary)]">{CATEGORY_LABELS[finding.category]}</p>
                  <p className="break-all font-mono text-[11px] text-[var(--text-muted)]">{finding.pageUrl}</p>
                </Link>
              </li>
            ))}
          </ul>
          {slice.pageCount > 1 && (
            <nav className="flex items-center justify-between text-[12px]" aria-label="Findings pages">
              <Button size="sm" variant="outline" disabled={slice.page <= 1} onClick={() => onPageChange(slice.page - 1)}>Previous</Button>
              <span className="text-[var(--text-muted)]">Page {slice.page} of {slice.pageCount}</span>
              <Button size="sm" variant="outline" disabled={slice.page >= slice.pageCount} onClick={() => onPageChange(slice.page + 1)}>Next</Button>
            </nav>
          )}
        </>
      )}
    </div>
  );
}
