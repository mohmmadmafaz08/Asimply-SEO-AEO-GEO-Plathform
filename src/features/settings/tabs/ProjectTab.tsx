import { Link } from 'react-router-dom';
import { Button } from '@/src/components/ui/button';
import { StatusBadge } from '@/src/components/shared/Badges';
import { Section } from '@/src/components/shared/Section';
import { formatDate, formatDateTime } from '@/src/lib/utils';
import { verificationMethodLabel } from '@/src/lib/verificationMethods';
import { canEditProject, useWorkspace } from '@/src/features/workspace/ProjectWorkspace';
import { onboardingPath } from '@/src/features/workspace/progress';
import { SettingsList, SettingsRow } from './SettingsRow';

export function ProjectTab() {
  const { project, organization, role } = useWorkspace();
  return (
    <div className="space-y-10">
      <Section title="Website project" description="Details stored for this website. The domain cannot be changed after verification.">
        <SettingsList>
          <SettingsRow label="Name">{project.name}</SettingsRow>
          <SettingsRow label="Domain"><span className="font-mono text-xs">{project.domain}</span></SettingsRow>
          <SettingsRow label="Website URL"><span className="break-all font-mono text-xs">{project.normalizedUrl}</span></SettingsRow>
          <SettingsRow label="Ownership"><StatusBadge status={project.verificationStatus} /></SettingsRow>
          <SettingsRow label="Verified">
            <span className="tabular-nums">{formatDateTime(project.verifiedAt)}</span> by {verificationMethodLabel(project.verificationMethod)}
          </SettingsRow>
          <SettingsRow label="Added"><span className="tabular-nums">{formatDate(project.createdAt)}</span></SettingsRow>
        </SettingsList>
      </Section>
      {canEditProject(role) && (
        <Section
          title="Add another website"
          description={`Each website is a separate project in ${organization.name}, with its own verification and business context. This project is not changed.`}
        >
          <Button asChild variant="outline">
            <Link to={onboardingPath({ mode: 'new-project', organizationId: organization.id })}>Add website</Link>
          </Button>
        </Section>
      )}
    </div>
  );
}
