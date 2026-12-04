import { Link } from 'react-router-dom';
import type { FindingSeverity } from '@/src/lib/api/auditSchemas';
import { SEVERITIES, SEVERITY_LABELS, type SeverityCounts } from '../model';
import { severitySwatchClass } from './primitives';

const LINK = 'rounded-[4px] hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]';

/**
 * Website findings per severity: a decorative stacked bar, with every count in the labelled list. A severity with
 * findings links to the issue list filtered to it.
 */
export function SeverityDistribution({ counts, hrefFor }: { counts: SeverityCounts; hrefFor?: (severity: FindingSeverity) => string }) {
  const present = SEVERITIES.filter((severity) => counts[severity] > 0);
  return (
    <div className="space-y-3">
      <div className="flex h-2.5 w-full gap-[2px] overflow-hidden rounded-[4px]" aria-hidden="true">
        {present.map((severity) => (
          <div key={severity} title={`${SEVERITY_LABELS[severity]}: ${counts[severity]}`}
            className={`h-full min-w-[3px] first:rounded-l-[4px] last:rounded-r-[4px] ${severitySwatchClass(severity)}`}
            style={{ width: `${(counts[severity] / counts.total) * 100}%` }} />
        ))}
      </div>
      <ul className="flex flex-wrap gap-x-5 gap-y-1.5 text-[13px]" aria-label="Website issues by severity">
        {SEVERITIES.map((severity) => {
          const content = (
            <>
              <span aria-hidden="true" className={`h-2 w-2 rounded-full ${severitySwatchClass(severity)}`} />
              <span className="text-[var(--text-secondary)]">{SEVERITY_LABELS[severity]}</span>
              <span className="tabular-nums font-medium text-[var(--text-primary)]">{counts[severity]}</span>
            </>
          );
          return (
            <li key={severity}>
              {hrefFor && counts[severity] > 0
                ? <Link to={hrefFor(severity)} className={`flex items-center gap-1.5 ${LINK}`}>{content}</Link>
                : <span className="flex items-center gap-1.5">{content}</span>}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
