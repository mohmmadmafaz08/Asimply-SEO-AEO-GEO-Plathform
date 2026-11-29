import { Link } from 'react-router-dom';
import { CheckCircle2, ExternalLink } from 'lucide-react';
import { PageHeader } from '@/src/components/layout/PageHeader';
import { Card, CardContent, CardHeader, CardTitle } from '@/src/components/ui/card';
import { StatusBadge } from '@/src/components/shared/Badges';
import { formatDate } from '@/src/lib/utils';
import { useWorkspace } from '@/src/features/workspace/ProjectWorkspace';
import { projectPath } from '@/src/features/workspace/sections';
import { verificationMethodLabel } from '@/src/lib/verificationMethods';
import { HomepageExtractionCard } from './HomepageExtractionCard';

function SetupItem({ label, detail, to }: { label: string; detail: string; to?: string }) {
  return (
    <li className="flex items-start gap-2.5">
      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[var(--success)]" aria-hidden="true" />
      <div className="min-w-0 text-[13px]">
        <div className="font-medium text-[var(--text-primary)]">{label}</div>
        <div className="truncate text-[var(--text-secondary)]">
          {detail}
          {to && (
            <>
              {' · '}
              <Link to={to} className="text-[var(--accent)] hover:underline">Edit</Link>
            </>
          )}
        </div>
      </div>
    </li>
  );
}

export function ProjectOverview() {
  const { project, organization } = useWorkspace();

  return (
    <div className="space-y-6">
      <PageHeader
        title={project.name}
        description={project.normalizedUrl}
        actions={
          <a
            href={project.normalizedUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 text-[13px] text-[var(--accent)] hover:underline"
          >
            Open website
            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="sr-only">(opens in a new tab)</span>
          </a>
        }
      />

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="space-y-6">
          <HomepageExtractionCard projectId={project.id} domain={project.domain} />
          <Card>
            <CardHeader>
              <CardTitle>Saved analysis</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-[13px] text-[var(--text-secondary)]">
              <p>
                No analysis results are stored for this website yet. Saved analysis runs, findings and
                recommended actions are not available yet, so Website Audit, the intelligence modules and
                the Action Plan are empty.
              </p>
            </CardContent>
          </Card>
        </div>

        <Card className="h-fit">
          <CardHeader>
            <div className="flex items-center justify-between gap-2">
              <CardTitle>Setup</CardTitle>
              <StatusBadge status={project.verificationStatus} />
            </div>
          </CardHeader>
          <CardContent>
            <ul className="space-y-3">
              <SetupItem label="Organization" detail={organization.name}
                to={projectPath(project.id, 'settings', 'organization')} />
              <SetupItem label="Website" detail={project.domain}
                to={projectPath(project.id, 'settings', 'project')} />
              <SetupItem label="Ownership verified"
                detail={`${formatDate(project.verifiedAt)} · ${verificationMethodLabel(project.verificationMethod)}`} />
              <SetupItem label="Business context" detail="Saved"
                to={projectPath(project.id, 'settings', 'business-context')} />
            </ul>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
