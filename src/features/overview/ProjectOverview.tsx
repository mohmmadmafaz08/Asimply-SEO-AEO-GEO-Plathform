import { Link } from 'react-router-dom';
import { ExternalLink } from 'lucide-react';
import { PageHeader } from '@/src/components/layout/PageHeader';
import { StatusBadge } from '@/src/components/shared/Badges';
import { Section } from '@/src/components/shared/Section';
import { Button } from '@/src/components/ui/button';
import { AiSummaryDigest } from '@/src/features/ai/AiSummaryDigest';
import { AnalysisPanel } from '@/src/features/analysis/AnalysisPanel';
import { SeoOverviewCard } from '@/src/features/seo/components/SeoOverviewCard';
import { canEditProject, useWorkspace } from '@/src/features/workspace/ProjectWorkspace';
import { projectPath } from '@/src/features/workspace/sections';
import { verificationMethodLabel } from '@/src/lib/verificationMethods';
import { formatDate } from '@/src/lib/utils';
import { FixFirstSection } from './FixFirstSection';

function SetupRow({ label, value, to }: { label: string; value: string; to?: string }) {
  return (
    <div className="flex items-baseline gap-3 py-1.5">
      <dt className="w-32 shrink-0 text-secondary">{label}</dt>
      <dd className="flex min-w-0 flex-1 items-baseline justify-between gap-3">
        <span className="min-w-0 break-words text-primary">{value}</span>
        {to && <Link to={to} className="shrink-0 text-accent hover:underline">Edit<span className="sr-only"> {label.toLowerCase()}</span></Link>}
      </dd>
    </div>
  );
}

function Setup() {
  const { project, organization } = useWorkspace();
  const settings = (tab: 'organization' | 'project' | 'business-context') => projectPath(project.id, 'settings', tab);
  return (
    <Section title="Setup" meta={<StatusBadge status={project.verificationStatus} />}>
      <dl className="divide-y divide-line border-y border-line text-sm">
        <SetupRow label="Organization" value={organization.name} to={settings('organization')} />
        <SetupRow label="Website" value={project.domain} to={settings('project')} />
        <SetupRow label="Ownership" value={`${verificationMethodLabel(project.verificationMethod)}, ${formatDate(project.verifiedAt)}`} />
        <SetupRow label="Business context" value="Saved" to={settings('business-context')} />
      </dl>
    </Section>
  );
}

export function ProjectOverview() {
  const { project, role } = useWorkspace();
  return (
    <div className="space-y-8">
      <PageHeader
        title={project.name}
        description={<span className="break-all font-mono text-xs">{project.normalizedUrl}</span>}
        actions={
          <Button asChild variant="outline">
            <a href={project.normalizedUrl} target="_blank" rel="noreferrer">
              Open website
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="sr-only">(opens in a new tab)</span>
            </a>
          </Button>
        }
      />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-x-12 gap-y-9 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="space-y-9">
          <AnalysisPanel projectId={project.id} canStart={canEditProject(role)} />
          <FixFirstSection projectId={project.id} />
        </div>
        <div className="grid grid-cols-[minmax(0,1fr)] content-start gap-9 md:max-xl:grid-cols-2 md:max-xl:gap-x-12">
          <SeoOverviewCard projectId={project.id} />
          <AiSummaryDigest projectId={project.id} />
          <Setup />
        </div>
      </div>
    </div>
  );
}
