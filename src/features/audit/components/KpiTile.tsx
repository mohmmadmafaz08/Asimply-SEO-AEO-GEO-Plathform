import { Link } from 'react-router-dom';
import { Metric } from '@/src/components/shared/Metrics';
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
    <Metric label={label} unavailable={!measured} value={measured ? value.value.toLocaleString('en') : 'Not available'}
      detail={measured ? detail : value.reason}
      action={href && measured && <Link to={href} className="text-xs font-medium text-accent hover:underline">{linkLabel ?? 'View'}</Link>} />
  );
}
