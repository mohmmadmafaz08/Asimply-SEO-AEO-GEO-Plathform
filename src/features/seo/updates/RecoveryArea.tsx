import { GROUPS, type UpdateDetail } from '@/src/lib/api/updatesSchemas';
import { DetailSection } from '@/src/features/audit/components/primitives';
import { useTasks } from '@/src/features/ai/useAi';
import { RecoveryAdvisor } from '@/src/features/ai/RecoveryAdvisor';
import type { SeoView } from '../view';
import { GROUP_LABELS } from './format';
import { ProgressTimeline } from './ProgressTimeline';
import { RecoveryItemCard } from './RecoveryItemCard';

/**
 * The recovery plan: deterministic recommendations from the assessment and investigation, the team's decisions on them,
 * the progress since, and optional AI advice. Recommendations become ordinary Action Plan tasks; none changes the website.
 */
export function RecoveryArea({ view, detail }: { view: SeoView; detail: UpdateDetail }) {
  const tasks = useTasks(view.projectId);
  const a = detail.assessment;
  if (!a) return <p className="text-sm text-secondary">The recovery plan is built with the assessment, which has not run yet.</p>;
  const items = a.result.recovery?.items ?? [];
  const titles = new Map([...(a.result.investigation?.items ?? []), ...items].map((item) => [item.key, item.title]));
  const decisions = new Map(detail.recovery.map((row) => [row.key, row]));
  return (
    <div className="space-y-8">
      <p className="text-sm text-secondary">
        {a.outcome === 'decline' || a.outcome === 'mixed'
          ? 'Steps to find out what changed and to improve the affected pages. They are not guaranteed to restore clicks; Google re-evaluates sites on its own schedule.'
          : a.outcome === 'pending' ? 'The update cannot be assessed yet, so the plan is to wait for complete data.'
          : 'No material decline was measured around this update, so the plan is limited to monitoring.'}
        {!view.canEdit && ' Viewers can read the plan; an owner, admin or editor decides on it.'}
      </p>
      {items.length === 0 ? <p className="text-sm text-secondary">No recommendation for this update.</p> : GROUPS.map((group) => {
        const groupItems = items.filter((item) => item.group === group);
        if (groupItems.length === 0) return null;
        return (
          <DetailSection key={group} title={GROUP_LABELS[group]}>
            <ul className="space-y-3">
              {groupItems.map((item) => <RecoveryItemCard key={item.key} view={view} updateId={detail.update.id} item={item} titles={titles}
                tasks={tasks.data ?? []} decision={decisions.get(item.key)} />)}
            </ul>
          </DetailSection>
        );
      })}
      <ProgressTimeline view={view} detail={detail} />
      {a.outcome !== 'not_applicable' && a.outcome !== 'insufficient_data' && <RecoveryAdvisor projectId={view.projectId} updateId={detail.update.id} />}
    </div>
  );
}
