import type { AiStatus, EvidenceLink } from '@/src/lib/api/aiSchemas';
import { auditPath } from '@/src/features/audit/auditParams';
import { competitorPath } from '@/src/features/competitors/competitorParams';
import { seoPath } from '@/src/features/seo/seoParams';
import { projectPath } from '@/src/features/workspace/sections';

/** Where an evidence item can be inspected in the app, or null when it has no screen of its own. */
export function evidenceHref(projectId: string, link: EvidenceLink): string | null {
  switch (link.kind) {
    case 'seo_page': return seoPath(projectId, 'pages', undefined, { page: link.key });
    case 'seo_query': return seoPath(projectId, 'keywords', undefined, { query: link.key });
    case 'seo_rec': return seoPath(projectId, 'opportunities', undefined, { rec: link.id });
    case 'audit_finding': return auditPath(projectId, 'issues', { runId: link.runId, findingId: link.id });
    case 'audit': return auditPath(projectId, 'overview', { runId: link.runId });
    case 'seo_performance': return seoPath(projectId, 'performance');
    case 'seo_event': return seoPath(projectId, 'monitoring', undefined, { event: link.id });
    case 'seo_update': return seoPath(projectId, 'updates', undefined, { update: link.id });
    case 'competitors': return competitorPath(projectId, link.view);
    case 'business_context': return projectPath(projectId, 'settings', 'business-context');
    case 'none': return null;
  }
}

export type AiGate = { canRun: boolean; reason: string | null };

/** Whether this user can generate now, and if not, the honest reason. Stored results stay readable either way. */
export function aiGate(status: AiStatus | undefined): AiGate {
  if (!status) return { canRun: false, reason: null };
  if (status.availability.status !== 'ready') {
    return { canRun: false, reason: `${status.availability.reason} Stored AI results remain available.` };
  }
  if (!status.projectVerified) return { canRun: false, reason: 'AI features need a verified, active website project.' };
  if (status.projectAuthorized === false) {
    return { canRun: false, reason: 'This project is not authorized to send data to the configured AI provider. Authorization is recorded on the server.' };
  }
  if (!status.canGenerate) return { canRun: false, reason: 'Viewers can read stored AI results. An owner, admin or editor can generate new ones.' };
  const { usedProject, projectLimit, usedOrg, orgLimit } = status.usage;
  if (usedProject >= projectLimit) return { canRun: false, reason: `The daily AI limit for this project is used (${usedProject} of ${projectLimit} requests in the last 24 hours).` };
  if (usedOrg >= orgLimit) return { canRun: false, reason: `The daily AI limit for this organization is used (${usedOrg} of ${orgLimit} requests in the last 24 hours).` };
  return { canRun: true, reason: null };
}
