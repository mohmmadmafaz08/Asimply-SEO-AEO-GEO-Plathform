import { Link } from 'react-router-dom';
import { PageHeader } from '@/src/components/layout/PageHeader';
import { Badge } from '@/src/components/ui/badge';
import { Button } from '@/src/components/ui/button';
import { Section } from '@/src/components/shared/Section';
import { useWorkspace } from './ProjectWorkspace';
import { UNAVAILABLE_MODULES, type UnavailableModuleId } from './modules';
import { projectPath } from './sections';

/** A module that is not built yet: says so first, then what it will contain and where to go now. */
export function ModuleUnavailable({ moduleId }: { moduleId: UnavailableModuleId }) {
  const { project } = useWorkspace();
  const module = UNAVAILABLE_MODULES[moduleId];

  return (
    <div className="space-y-8">
      <PageHeader title={module.title} description={module.description} />
      <Section
        title={`No data for ${project.domain}`}
        meta={<Badge>Not available yet</Badge>}
        description="This module is not built yet, so nothing is measured or estimated here. When it is available, it will show:"
        className="max-w-2xl"
      >
        <ul className="divide-y divide-line border-y border-line text-sm text-primary">
          {module.willShow.map((item) => <li key={item} className="py-2.5">{item}</li>)}
        </ul>
        <Button asChild variant="outline" className="mt-5">
          <Link to={projectPath(project.id, module.action.section, module.action.settingsTab)}>
            {module.action.label}
          </Link>
        </Button>
      </Section>
    </div>
  );
}
