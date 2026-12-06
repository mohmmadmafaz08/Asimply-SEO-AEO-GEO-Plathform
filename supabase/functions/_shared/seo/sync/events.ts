// The Inngest event that starts one Search Console synchronization. The event id is the run id, so a repeated send
// of the same run is deduplicated by Inngest; the worker also refuses runs that already finished.
export const GSC_SYNC_REQUESTED_EVENT = 'seo/gsc.sync.requested';

export function gscSyncEvent(runId: string, projectId: string) {
  return { id: `gsc-sync-${runId}`, name: GSC_SYNC_REQUESTED_EVENT, data: { runId, projectId } };
}
