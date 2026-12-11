import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Section } from '@/src/components/shared/Section';
import { queryKeys } from '@/src/lib/api/queryKeys';
import { BusinessContextForm } from '@/src/features/onboarding/BusinessContextForm';
import { canEditProject, useWorkspace } from '@/src/features/workspace/ProjectWorkspace';
import { projectPath } from '@/src/features/workspace/sections';

export function BusinessContextTab() {
  const { project, role } = useWorkspace();
  const queryClient = useQueryClient();

  return (
    <Section
      title="Business context"
      description={(
        <>
          Industry, locations, products, audience and competitors for {project.domain}. After a change, you can{' '}
          <Link to={projectPath(project.id)} className="text-accent underline underline-offset-2">run the analysis again</Link>{' '}
          on Overview.
        </>
      )}
    >
      <BusinessContextForm
        projectId={project.id}
        canEdit={canEditProject(role)}
        submitLabel="Save changes"
        onSaved={() => queryClient.invalidateQueries({ queryKey: queryKeys.businessContext(project.id) })}
      />
    </Section>
  );
}
