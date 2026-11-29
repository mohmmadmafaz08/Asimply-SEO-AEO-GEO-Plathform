import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/src/components/ui/card';
import { queryKeys } from '@/src/lib/api/queryKeys';
import { BusinessContextForm } from '@/src/features/onboarding/BusinessContextForm';
import { canEditProject, useWorkspace } from '@/src/features/workspace/ProjectWorkspace';
import { projectPath } from '@/src/features/workspace/sections';

export function BusinessContextTab() {
  const { project, role } = useWorkspace();
  const queryClient = useQueryClient();

  return (
    <Card>
      <CardHeader>
        <CardTitle>Business context</CardTitle>
        <CardDescription>
          Industry, locations, products, audience and competitors for {project.domain}. To check your homepage
          again after a change, run{' '}
          <Link to={projectPath(project.id)} className="text-[var(--accent)] hover:underline">homepage extraction</Link>{' '}
          on Overview.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <BusinessContextForm
          projectId={project.id}
          canEdit={canEditProject(role)}
          submitLabel="Save changes"
          onSaved={async () => {
            await queryClient.invalidateQueries({ queryKey: queryKeys.businessContext(project.id) });
            toast.success('Business context saved');
          }}
        />
      </CardContent>
    </Card>
  );
}
