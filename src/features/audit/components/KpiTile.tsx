import { Link } from 'react-router-dom';
import { ChevronRight } from 'lucide-react';
import type { Measured } from '../overviewModel';

type Props = {
  label: string;
  value: Measured<number>;
  detail: string;
  href?: string;
  linkLabel?: string;
};

/**
 * A headline count with what it covers. A value the analysis did not collect reads "Not available" with the
 * reason, never 0. The link opens the list the number counts.
 */
export function KpiTile({ label, value, detail, href, linkLabel }: Props) {
  const measured = value.kind === 'measured';
  return (
    <div className="flex flex-col rounded-[8px] border border-[var(--border)] bg-[var(--bg)] px-3.5 py-3">
      <dt className="text-[12px] text-[var(--text-secondary)]">{label}</dt>
      <dd className="mt-1 text-[22px] font-semibold tabular-nums leading-7 text-[var(--text-primary)]">
        {measured ? value.value.toLocaleString('en') : <span className="text-[15px] font-medium text-[var(--text-secondary)]">Not available</span>}
      </dd>
      <dd className="mt-0.5 text-[12px] leading-4 text-[var(--text-secondary)]">{measured ? detail : value.reason}</dd>
      {href && measured && (
        <dd className="mt-auto pt-2">
          <Link to={href} className="inline-flex items-center gap-0.5 rounded-[4px] text-[12px] font-medium text-[var(--accent)] hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--accent)]">
            {linkLabel ?? 'View'}<ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </dd>
      )}
    </div>
  );
}
