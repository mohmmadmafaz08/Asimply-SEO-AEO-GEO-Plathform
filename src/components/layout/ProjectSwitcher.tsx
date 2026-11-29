import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Check, ChevronsUpDown, Globe, Plus, Search } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/src/components/ui/popover';
import { Button } from '@/src/components/ui/button';
import { Input } from '@/src/components/ui/input';
import { useAppSession } from '@/src/lib/session';

export function ProjectSwitcher() {
  const { projects, activeProject, setActiveProjectId } = useAppSession();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const navigate = useNavigate();

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return projects;
    return projects.filter(
      (p) => p.name.toLowerCase().includes(q) || p.domain.toLowerCase().includes(q)
    );
  }, [projects, query]);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          role="combobox"
          aria-expanded={open}
          className="h-8 max-w-[220px] justify-between gap-2 px-2.5"
        >
          <span className="flex items-center gap-1.5 truncate">
            <Globe className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
            <span className="truncate">
              {activeProject ? activeProject.domain : 'Select website'}
            </span>
          </span>
          <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 p-2">
        <div className="relative mb-2">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Find website..."
            className="h-8 pl-8 text-[12px]"
          />
        </div>
        <div className="max-h-52 space-y-0.5 overflow-y-auto">
          {filtered.length === 0 ? (
            <div className="px-2 py-4 text-center text-[12px] text-[var(--text-muted)]">
              No websites found
            </div>
          ) : (
            filtered.map((project) => {
              const selected = activeProject?.id === project.id;
              return (
                <button
                  key={project.id}
                  type="button"
                  onClick={() => {
                    setActiveProjectId(project.id);
                    setOpen(false);
                  }}
                  className="flex w-full items-center justify-between rounded-[6px] px-2.5 py-1.5 text-left text-[13px] hover:bg-[var(--surface-subtle)] cursor-pointer"
                >
                  <div className="min-w-0">
                    <div className="truncate font-medium text-[var(--text-primary)]">
                      {project.name}
                    </div>
                    <div className="truncate font-mono text-[11px] text-[var(--text-muted)]">
                      {project.domain} · {project.verificationStatus}
                    </div>
                  </div>
                  {selected && <Check className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />}
                </button>
              );
            })
          )}
        </div>
        <div className="mt-2 border-t border-[var(--border)] pt-2">
          <button
            type="button"
            onClick={() => {
              setOpen(false);
              navigate('/onboarding?step=2');
            }}
            className="flex w-full items-center gap-2 rounded-[6px] px-2.5 py-1.5 text-[13px] font-medium text-[var(--accent)] hover:bg-[var(--accent-soft)] cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            Add website
          </button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
