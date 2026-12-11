import { useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Check, ChevronsUpDown, Globe, Plus, Search } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/src/components/ui/popover';
import { Button } from '@/src/components/ui/button';
import { Input } from '@/src/components/ui/input';
import { useAppSession } from '@/src/lib/session';
import { useWorkspace } from '@/src/features/workspace/ProjectWorkspace';
import { isProjectConfigured, onboardingPath } from '@/src/features/workspace/progress';
import { parseWorkspacePath, projectPath } from '@/src/features/workspace/sections';
import type { Project } from '@/src/lib/types';

export function ProjectSwitcher() {
  const { projects } = useAppSession();
  const { project: current, organization, role } = useWorkspace();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const canCreate = role !== 'viewer';

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return projects
      .filter((project) => project.organizationId === organization.id)
      .filter((project) => !q || project.name.toLowerCase().includes(q) || project.domain.toLowerCase().includes(q));
  }, [projects, organization.id, query]);

  const select = (project: Project) => {
    setOpen(false);
    if (!isProjectConfigured(project)) {
      navigate(onboardingPath({ projectId: project.id }));
      return;
    }
    const { section, settingsTab } = parseWorkspacePath(pathname);
    navigate(projectPath(project.id, section ?? 'overview', settingsTab ?? undefined));
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          role="combobox"
          aria-expanded={open}
          aria-label={`Website project: ${current.name}`}
          className="h-8 min-w-0 max-w-[220px] shrink justify-between gap-2 px-2.5"
        >
          <span className="flex min-w-0 items-center gap-1.5 truncate">
            <Globe className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" aria-hidden="true" />
            <span className="truncate">{current.domain}</span>
          </span>
          <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 p-2">
        <div className="relative mb-2">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Find website..."
            aria-label="Find website"
            className="h-8 pl-8 text-[12px]"
          />
        </div>
        <div className="max-h-52 space-y-0.5 overflow-y-auto" role="listbox" aria-label={`Websites in ${organization.name}`}>
          {filtered.length === 0 ? (
            <div className="px-2 py-4 text-center text-[12px] text-[var(--text-muted)]">No websites found</div>
          ) : (
            filtered.map((project) => {
              const selected = current.id === project.id;
              const configured = isProjectConfigured(project);
              return (
                <button
                  key={project.id}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  onClick={() => select(project)}
                  className="flex w-full items-center justify-between rounded-[6px] px-2.5 py-1.5 text-left text-[13px] hover:bg-[var(--surface-subtle)] cursor-pointer"
                >
                  <div className="min-w-0">
                    <div className="truncate font-medium text-[var(--text-primary)]">{project.name}</div>
                    <div className="truncate font-mono text-[11px] text-[var(--text-muted)]">
                      {project.domain} · {configured ? 'ready' : 'setup incomplete'}
                    </div>
                  </div>
                  {selected && <Check className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" aria-hidden="true" />}
                </button>
              );
            })
          )}
        </div>
        {canCreate && (
          <div className="mt-2 border-t border-[var(--border)] pt-2">
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                navigate(onboardingPath({ mode: 'new-project', organizationId: organization.id }));
              }}
              className="flex w-full items-center gap-2 rounded-[6px] px-2.5 py-1.5 text-[13px] font-medium text-[var(--accent)] hover:bg-[var(--accent-soft)] cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              Add website
            </button>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
