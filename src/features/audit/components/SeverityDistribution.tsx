import { SEVERITIES, SEVERITY_LABELS, type SeverityCounts } from '../model';
import { severitySwatchClass } from './primitives';

/** Website findings per severity: a decorative stacked bar, with every count in the labelled list. */
export function SeverityDistribution({ counts }: { counts: SeverityCounts }) {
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
      <ul className="flex flex-wrap gap-x-5 gap-y-1.5 text-[13px]" aria-label="Findings by severity">
        {SEVERITIES.map((severity) => (
          <li key={severity} className="flex items-center gap-1.5">
            <span aria-hidden="true" className={`h-2 w-2 rounded-full ${severitySwatchClass(severity)}`} />
            <span className="text-[var(--text-secondary)]">{SEVERITY_LABELS[severity]}</span>
            <span className="tabular-nums font-medium text-[var(--text-primary)]">{counts[severity]}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
