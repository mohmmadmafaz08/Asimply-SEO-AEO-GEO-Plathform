import { RefreshCw } from 'lucide-react';
import { Button } from '@/src/components/ui/button';
import { StatusText } from '@/src/components/shared/Dot';
import type { UpdateList } from '@/src/lib/api/updatesSchemas';
import { formatDateTime } from '@/src/lib/utils';
import { errorMessage } from '@/src/features/audit/useAudit';
import type { SeoView } from '../view';
import { formatDay } from '../dateRange';
import { Panel } from '../components/Panel';
import { useAssessUpdates } from './useUpdates';

const DAY = 86_400_000;

/** Where the updates come from, how fresh they are, and which data of this project they can be compared with. */
export function UpdatesStatus({ view, list }: { view: SeoView; list: UpdateList }) {
  const assess = useAssessUpdates(view.projectId);
  const sync = list.sync;
  const stale = !sync?.last_success_at || Date.now() - Date.parse(sync.last_success_at) > 2 * DAY;
  const range = list.data_range;
  const earliest = list.updates.at(-1)?.start_date;
  const engine = list.updates.find((item) => item.assessment)?.assessment?.engine_version;
  return (
    <Panel title="Source and data" label={<span className="text-xs text-muted">Official · Google Search Status Dashboard</span>}>
      <dl className="grid gap-x-8 gap-y-3 text-sm sm:grid-cols-3">
        <div className="space-y-0.5">
          <dt className="text-xs text-secondary">Official updates</dt>
          <dd className="text-primary">
            {sync?.last_success_at ? <>Checked {formatDateTime(sync.last_success_at)}</> : 'Not checked yet'}
            {sync?.last_status === 'failed' && (
              <span className="block"><StatusText tone="medium">Last check failed ({sync.last_error_code ?? 'unknown'}); stored updates are kept</StatusText></span>
            )}
            {stale && sync?.last_status !== 'failed' && <span className="block text-xs text-muted">Checked every 3 hours when the scheduler runs.</span>}
          </dd>
        </div>
        <div className="space-y-0.5">
          <dt className="text-xs text-secondary">This project's Search Console data</dt>
          <dd className="text-primary">
            {range?.first_day && range.last_day ? `${formatDay(range.first_day)} – ${formatDay(range.last_day)} (final days)` : 'None collected'}
          </dd>
        </div>
        <div className="space-y-0.5">
          <dt className="text-xs text-secondary">Assessments</dt>
          <dd className="text-primary">Recomputed after each Search Console synchronization.{engine ? ` Rules ${engine}.` : ''}</dd>
        </div>
      </dl>
      <p className="text-xs text-muted">
        Only updates Google announced on its Search Status Dashboard are listed; industry speculation is not.{earliest ? ` The stored announcements go back to ${formatDay(earliest)}; Google's feed does not list older ones.` : ''} An assessment compares this
        site&apos;s data before and after an update. It shows what changed around the update, never that the update caused it.
      </p>
      {view.canEdit && (
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="outline" size="sm" loading={assess.isPending} onClick={() => assess.mutate()}>
            {!assess.isPending && <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />}Re-assess on collected data
          </Button>
          {assess.isError && <p role="alert" className="text-sm text-critical">{errorMessage(assess.error, 'Could not assess the updates.')}</p>}
          {assess.isSuccess && <p role="status" className="text-sm text-secondary">Assessed {assess.data.assessment.assessed} updates.</p>}
        </div>
      )}
    </Panel>
  );
}
