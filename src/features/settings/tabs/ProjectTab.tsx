import { Link } from 'react-router-dom';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/src/components/ui/card';
import { Button } from '@/src/components/ui/button';
import { StatusBadge } from '@/src/components/shared/Badges';
import { formatDate, formatDateTime } from '@/src/lib/utils';
import { verificationMethodLabel } from '@/src/lib/verificationMethods';
import { canEditProject, useWorkspace } from '@/src/features/workspace/ProjectWorkspace';
import { onboardingPath } from '@/src/features/workspace/progress';
import { SettingsRow } from './SettingsRow';

export function ProjectTab() {
  const { project, organization, role } = useWorkspace();
  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle>Website project</CardTitle>
          <CardDescription>Details stored for this website. The domain cannot be changed after verification.</CardDescription>
        </CardHeader>
        <CardContent>
          <dl className="divide-y divide-[var(--border)]">
            <SettingsRow label="Name">{project.name}</SettingsRow>
            <SettingsRow label="Domain"><span className="font-mono text-[12px]">{project.domain}</span></SettingsRow>
            <SettingsRow label="Website URL"><span className="font-mono text-[12px]">{project.normalizedUrl}</span></SettingsRow>
            <SettingsRow label="Ownership"><StatusBadge status={project.verificationStatus} /></SettingsRow>
            <SettingsRow label="Verified">
              {formatDateTime(project.verifiedAt)} · {verificationMethodLabel(project.verificationMethod)}
            </SettingsRow>
            <SettingsRow label="Added">{formatDate(project.createdAt)}</SettingsRow>
          </dl>
        </CardContent>
      </Card>
      {canEditProject(role) && (
        <Card>
          <CardHeader>
            <CardTitle>Add another website</CardTitle>
            <CardDescription>
              Each website is a separate project in {organization.name} with its own verification and business
              context. This project is not changed.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button asChild variant="outline" size="sm">
              <Link to={onboardingPath({ mode: 'new-project', organizationId: organization.id })}>Add website</Link>
            </Button>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
