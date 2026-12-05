import { Link } from 'react-router-dom';
import { Button } from '@/src/components/ui/button';
import { comparePath } from '../compareParams';
import { incompatibleText } from '../comparisonModel';
import { auditPath } from '../auditParams';

type Props = {
  projectId: string;
  baseId: string;
  currentId: string;
  /** null: one of the analyses does not exist for this project or is not accessible. */
  reason: string | null;
};

/**
 * An explicitly selected pair the server did not compare, with the reason it gave and ways out. The pair is never
 * replaced automatically: every action is the user's choice.
 */
export function ComparePairProblem({ projectId, baseId, currentId, reason }: Props) {
  const text = reason === null
    ? 'One or both of these analyses do not exist for this project, or you do not have access to them.'
    : incompatibleText(reason).text;
  return (
    <div role="alert" className="space-y-3 rounded-[8px] border border-[var(--medium)]/40 bg-[var(--medium-soft)] p-4 text-[13px]">
      <div>
        <p className="font-semibold text-[var(--text-primary)]">These analyses cannot be compared</p>
        <p className="mt-1 text-[var(--text-secondary)]">{text}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        {reason === 'base_not_older' && (
          <Button asChild size="sm"><Link to={comparePath(projectId, { baseId: currentId, currentId: baseId })} replace>Swap baseline and current</Link></Button>
        )}
        {(reason === 'scope_differs' || reason === 'same_run') && (
          <Button asChild size="sm"><Link to={comparePath(projectId, { currentId })} replace>Use the previous analysis of the same scope</Link></Button>
        )}
        <Button asChild size="sm" variant="outline"><Link to={comparePath(projectId)}>Compare the latest two analyses</Link></Button>
        <Button asChild size="sm" variant="outline"><Link to={auditPath(projectId, 'history')}>Open analysis history</Link></Button>
      </div>
    </div>
  );
}
