import { Link } from 'react-router-dom';
import { Clock } from 'lucide-react';
import { PageHeader } from '@/src/components/layout/PageHeader';
import { Card, CardContent } from '@/src/components/ui/card';
import { Button } from '@/src/components/ui/button';
import { useWorkspace } from './ProjectWorkspace';
import { UNAVAILABLE_MODULES, type UnavailableModuleId } from './modules';
import { projectPath } from './sections';

export function ModuleUnavailable({ moduleId }: { moduleId: UnavailableModuleId }) {
  const { project } = useWorkspace();
  const module = UNAVAILABLE_MODULES[moduleId];

  return (
    <div className="space-y-6">
      <PageHeader title={module.title} description={module.description} />
      <Card>
        <CardContent className="space-y-5 p-6">
          <div className="flex items-start gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] border border-[var(--border)] bg-[var(--surface-subtle)] text-[var(--text-muted)]">
              <Clock className="h-4 w-4" aria-hidden="true" />
            </div>
            <div>
              <p className="inline-flex rounded-[4px] border border-[var(--border)] bg-[var(--surface-subtle)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--text-secondary)]">
                Not available yet
              </p>
              <h2 className="mt-2 text-[15px] font-semibold text-[var(--text-primary)]">
                {module.title} has no data for {project.domain} yet
              </h2>
              <p className="mt-1 max-w-2xl text-[13px] leading-5 text-[var(--text-secondary)]">
                This module is not built yet, so nothing is measured or estimated here. When it is
                available, it will show:
              </p>
            </div>
          </div>
          <ul className="ml-12 list-disc space-y-1.5 pl-4 text-[13px] leading-5 text-[var(--text-secondary)]">
            {module.willShow.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
          <div className="ml-12">
            <Button asChild variant="outline" size="sm">
              <Link to={projectPath(project.id, module.action.section, module.action.settingsTab)}>
                {module.action.label}
              </Link>
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
