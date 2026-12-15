import { evidenceLinkSchema, type SeoTask } from '@/src/lib/api/aiSchemas';
import { auditPath } from '@/src/features/audit/auditParams';
import { competitorPath } from '@/src/features/competitors/competitorParams';
import { seoPath } from '@/src/features/seo/seoParams';
import { evidenceHref } from '../links';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DIGEST = /^[0-9a-f]{64}$/;

export type SourceLink = { text: string; href: string } | null;

/** An audit finding link in the task evidence: { kind, runId, id } itself, or an AI source's { link }. */
function findingLink(projectId: string, evidence: unknown[]): string | null {
  for (const entry of evidence) {
    const candidate = typeof entry === 'object' && entry !== null && 'link' in entry ? (entry as { link: unknown }).link : entry;
    const link = evidenceLinkSchema.safeParse(candidate);
    if (link.success && link.data.kind === 'audit_finding') return evidenceHref(projectId, link.data);
  }
  return null;
}

/** Where the task came from, linked back to the screen that shows it; null when it has no screen of its own. */
export function sourceLink(projectId: string, task: Pick<SeoTask, 'source' | 'source_ref' | 'evidence' | 'page_key_hex'>): SourceLink {
  switch (task.source) {
    case 'audit_finding':
      return { text: 'Open the finding in Website Audit', href: findingLink(projectId, task.evidence) ?? auditPath(projectId, 'issues') };
    case 'recommendation': {
      // An executable task from a recommendation has the ref "<recommendation id>:<action type>".
      const rec = task.source_ref?.split(':')[0];
      return rec && UUID.test(rec)
        ? { text: 'Open the opportunity in SEO Intelligence', href: seoPath(projectId, 'opportunities', undefined, { rec }) }
        : null;
    }
    case 'suggestion':
      return task.page_key_hex && DIGEST.test(task.page_key_hex)
        ? { text: 'Open the page and its saved suggestions', href: seoPath(projectId, 'pages', undefined, { page: task.page_key_hex }) }
        : null;
    case 'performance_event':
      return task.source_ref && UUID.test(task.source_ref)
        ? { text: 'Open the alert in SEO Intelligence', href: seoPath(projectId, 'monitoring', undefined, { event: task.source_ref }) }
        : null;
    case 'algorithm_update': {
      // A recovery task has the ref "<update id>:<item key>[:<action type>]".
      const update = task.source_ref?.split(':')[0];
      return update && UUID.test(update)
        ? { text: 'Open the recovery plan of the update', href: seoPath(projectId, 'updates', undefined, { update, area: 'recovery' }) }
        : null;
    }
    case 'competitor':
      return { text: 'Open the opportunity in Competitors', href: competitorPath(projectId, 'opportunities') };
    default:
      return null;
  }
}
